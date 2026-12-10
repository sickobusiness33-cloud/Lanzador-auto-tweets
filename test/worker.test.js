// The Worker end to end through its own fetch handler: D1 is SQLite in memory (helpers/d1.js),
// Workers AI and the outside web are doubles. No network, no X.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fakeD1 } from "./helpers/d1.js";

register("./helpers/loader.mjs", import.meta.url);
const worker = (await import("../src/index.js")).default;

const DB = fakeD1();              // one database: the Worker creates its tables once per module
const TOKEN = "test-admin-token";
const RSS_URL = "https://noticierovoid.com/rss.xml";
const HISTORY_URL = "https://stayliquid.tech/api/copy/history";
const realFetch = globalThis.fetch;

let aiAnswers = [];               // what Workers AI answers, in order; the last one repeats
let aiCalls = 0;
let rssItems = [];
let historyItems = [];

const AI = {
  run: async () => {
    aiCalls++;
    const text = aiAnswers.length > 1 ? aiAnswers.shift() : (aiAnswers[0] ?? "");
    return { response: text };
  }
};

function rss(items) {
  const body = items.map(i => `<item><title>${i.title}</title><link>${i.link}</link><description>${i.description || ""}</description><pubDate>${new Date().toUTCString()}</pubDate></item>`).join("");
  return `<?xml version="1.0"?><rss><channel>${body}</channel></rss>`;
}

const HEARTBEAT = "https://heartbeat.test/beat";
let heartbeats = 0;
let heartbeatDown = false;
let xPosts = [];

globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === RSS_URL) return new Response(rss(rssItems), { headers: { "content-type": "application/rss+xml" } });
  if (url === HISTORY_URL) return Response.json({ items: historyItems });
  if (url === HEARTBEAT) {
    heartbeats++;
    if (heartbeatDown) throw new TypeError("network down");
    return new Response("ok");
  }
  if (url === "https://api.x.com/2/tweets") {
    xPosts.push(JSON.parse(init.body));
    return Response.json({ data: { id: String(1000 + xPosts.length) } }, { status: 201 });
  }
  throw new Error(`unexpected fetch in a test: ${url}`);
};
after(() => { globalThis.fetch = realFetch; });

// Fake X credentials (names from the Worker's secrets; the values are test strings).
const X_ENV = { SL_X_CONSUMER_KEY: "test-consumer-key", SL_X_CONSUMER_SECRET: "test-consumer-secret", SL_X_ACCESS_TOKEN: "test-access-token", SL_X_ACCESS_TOKEN_SECRET: "test-access-secret" };

async function api(path, body = {}, bot = "stayliquid", extraEnv = {}) {
  const request = new Request(`https://launcher.test${path}?bot=${bot}`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const response = await worker.fetch(request, { DB, AI, ADMIN_TOKEN: TOKEN, ...extraEnv }, { waitUntil() {} });
  return response.json();
}

const rows = sql => DB.sql.prepare(sql).all();

function insertTweet({ text, mode = "manual", status = "pending", articleUrl, topic, summary = null }) {
  DB.sql.prepare(
    "INSERT INTO tweets(bot, text, mode, status, article_url, article_title, article_summary, topic, created_at) VALUES('stayliquid', ?, ?, ?, ?, 'test', ?, ?, ?)"
  ).run(text, mode, status, articleUrl, summary, topic, new Date().toISOString());
}

beforeEach(async () => {
  await api("/api/config", {});   // creates the tables on the first call
  for (const table of ["tweets", "tw_log", "tw_locks", "tw_config"]) DB.sql.exec(`DELETE FROM ${table}`);
  aiAnswers = [];
  aiCalls = 0;
  rssItems = [];
  historyItems = [];
  heartbeats = 0;
  heartbeatDown = false;
  xPosts = [];
});

const NEWS = { title: "Bitcoin and Ethereum ETF inflows rise again", link: "https://noticierovoid.com/news/etf-inflows", description: "Crypto funds saw inflows." };
const BREAKS_BRAKES = "Bitcoin keeps climbing this week, so copy the bot today and ride it with us.";

test("a news text that breaks the brakes twice is kept in Errores and the AI is not paid again for it", async () => {
  rssItems = [NEWS];
  aiAnswers = [BREAKS_BRAKES];
  const first = await api("/api/generate", { count: 1, mode: "manual", topic: "crypto" });
  assert.equal(first.ok, false);
  assert.equal(aiCalls, 2);
  const stored = rows("SELECT status, article_url, error, scheduled_at FROM tweets");
  assert.equal(stored.length, 1);
  assert.equal(stored[0].status, "error");
  assert.equal(stored[0].article_url, NEWS.link);
  assert.equal(stored[0].scheduled_at, null);
  assert.match(stored[0].error, /^No se publica: invita a copiar el bot/);

  await api("/api/generate", { count: 1, mode: "manual", topic: "crypto" });
  assert.equal(aiCalls, 2, "the same article went back to the AI");
});

test("brakes broken first and an empty answer next still keeps the text in Errores", async () => {
  rssItems = [NEWS];
  aiAnswers = [BREAKS_BRAKES, ""];
  await api("/api/generate", { count: 1, mode: "manual", topic: "crypto" });
  const stored = rows("SELECT status, text FROM tweets");
  assert.equal(stored.length, 1);
  assert.equal(stored[0].status, "error");
  assert.match(stored[0].text, /copy the bot/);
});

test("a short text that breaks the brakes, then an empty answer, is kept in Errores and not paid for again", async () => {
  rssItems = [NEWS];
  aiAnswers = ["Copy the bot now", ""];   // under 20 characters
  await api("/api/generate", { count: 1, mode: "manual", topic: "crypto" });
  assert.equal(aiCalls, 2);
  const stored = rows("SELECT status, text FROM tweets");
  assert.equal(stored.length, 1, "the short broken text was not kept, so its article stays free");
  assert.equal(stored[0].status, "error");
  assert.match(stored[0].text, /Copy the bot/);

  await api("/api/generate", { count: 1, mode: "manual", topic: "crypto" });
  assert.equal(aiCalls, 2, "the same article went back to the AI");
});

test("an old trades tweet waiting by hand does not block the live terminal", async () => {
  insertTweet({ text: "StayLiquid bot closed a +40% trade, copy it now", articleUrl: "stayliquid:trade:old1", topic: "trades" });
  const now = Date.now();
  historyItems = [
    { mint: "M1", side: "buy", sol: 1, at: now - 2 * 3600000, sig: "b1" },
    { mint: "M1", side: "sell", sol: 1.2, sellFrac: 1, at: now - 3600000, sig: "s1" }
  ];
  const out = await api("/api/generate", { count: 1, mode: "manual", topic: "trades" });
  assert.equal(out.ok, true, out.error);
  const terminal = rows("SELECT text FROM tweets WHERE article_url='stayliquid:terminal:s1'");
  assert.equal(terminal.length, 1);
  assert.match(terminal[0].text, /StayLiquid live terminal/);
  assert.equal(aiCalls, 0, "the terminal is a template, no AI");
});

test("a terminal tweet already waiting still holds the next one back", async () => {
  insertTweet({ text: "waiting terminal", articleUrl: "stayliquid:terminal:s0", topic: "trades" });
  const now = Date.now();
  historyItems = [
    { mint: "M1", side: "buy", sol: 1, at: now - 2 * 3600000, sig: "b1" },
    { mint: "M1", side: "sell", sol: 1.2, sellFrac: 1, at: now - 3600000, sig: "s1" }
  ];
  const out = await api("/api/generate", { count: 1, mode: "manual", topic: "trades" });
  assert.equal(out.ok, false);
  assert.equal(rows("SELECT id FROM tweets").length, 1);
});

test("a normal round creates the news, the terminal and the promo tweets, all within the brakes and 280 characters", async () => {
  rssItems = [NEWS];
  const now = Date.now();
  historyItems = [
    { mint: "M1", side: "buy", sol: 1, at: now - 3 * 3600000, sig: "b1" },
    { mint: "M1", side: "sell", sol: 0.7, sellFrac: 1, at: now - 2 * 3600000, sig: "s1" },
    { mint: "M2", side: "buy", sol: 0.5, at: now - 2 * 3600000, sig: "b2" },
    { mint: "M2", side: "sell", sol: 0.9, sellFrac: 1, at: now - 3600000, sig: "s2" }
  ];
  aiAnswers = ["Watch every buy and sell of the bot on the live terminal, wins and losses included."];
  const out = await api("/api/generate", { count: 8, mode: "manual" });
  assert.equal(out.ok, true, out.error);
  const made = rows("SELECT topic, text, status FROM tweets ORDER BY id");
  const topics = new Set(made.map(t => t.topic));
  for (const topic of ["trades", "promo"]) assert.ok(topics.has(topic), `no ${topic} tweet`);
  assert.ok(topics.has("crypto") || topics.has("memecoins"), "no news tweet");
  for (const t of made) {
    assert.equal(t.status, "pending");
    assert.ok([...t.text.replace(/https?:\/\/\S+/g, "x".repeat(23))].length <= 280, t.text);
  }
  const terminal = made.find(t => t.topic === "trades").text;
  assert.match(terminal, /2 trades closed, 1 in profit, 1 at a loss/);
  assert.match(terminal, /Total \+0\.100 SOL, gross/);
});

const lastId = () => DB.sql.prepare("SELECT MAX(id) AS id FROM tweets").get().id;

test("an old AI trades tweet is not published", async () => {
  insertTweet({ text: "StayLiquid bot closed a +40% trade today", articleUrl: "stayliquid:trade:old3", topic: "trades" });
  const out = await api(`/api/tweets/${lastId()}/publish`);
  assert.equal(out.ok, false);
  assert.match(out.error, /antes de la plantilla del terminal/);
});

test("a hand-written tweet in the trades topic is not taken for an old AI trades tweet", async () => {
  const created = await api("/api/tweets/create", { text: "The live terminal shows every trade of the bot, wins and losses.", mode: "manual", topic: "trades" });
  assert.equal(created.ok, true, created.error);
  const out = await api(`/api/tweets/${lastId()}/publish`);
  assert.doesNotMatch(out.error || "", /antes de la plantilla del terminal/);
});

test("an old trades tweet edited by hand can go out: «edit it» is a real way out", async () => {
  insertTweet({ text: "StayLiquid bot closed a +40% trade today", articleUrl: "stayliquid:trade:old4", topic: "trades" });
  const id = lastId();
  const edited = await api(`/api/tweets/${id}/edit`, { text: "The live terminal shows every trade of the bot, wins and losses." });
  assert.equal(edited.ok, true, edited.error);
  const out = await api(`/api/tweets/${id}/publish`);
  assert.doesNotMatch(out.error || "", /antes de la plantilla del terminal/);
});

test("publishing sends one heartbeat after the tweet is on X", async () => {
  await api("/api/tweets/create", { text: "The live terminal shows every trade of the bot, wins and losses.", mode: "manual", topic: "promo" });
  const out = await api(`/api/tweets/${lastId()}/publish`, {}, "stayliquid", { ...X_ENV, HEARTBEAT_URL: HEARTBEAT });
  assert.equal(out.ok, true, out.error);
  assert.equal(xPosts.length, 1);
  assert.equal(heartbeats, 1);
  assert.equal(rows(`SELECT status FROM tweets WHERE id=${lastId()}`)[0].status, "published");
});

test("a heartbeat that fails never turns a published tweet into an error", async () => {
  heartbeatDown = true;
  await api("/api/tweets/create", { text: "The live terminal shows every trade of the bot, wins and losses.", mode: "manual", topic: "promo" });
  const out = await api(`/api/tweets/${lastId()}/publish`, {}, "stayliquid", { ...X_ENV, HEARTBEAT_URL: HEARTBEAT });
  assert.equal(out.ok, true, out.error);
  assert.equal(rows(`SELECT status FROM tweets WHERE id=${lastId()}`)[0].status, "published");
  const warn = rows("SELECT message FROM tw_log WHERE level='warn'").map(r => r.message).join(" | ");
  assert.match(warn, /latido de Better Stack no salió \(error de red/);
  assert.doesNotMatch(warn, /heartbeat\.test/, "the secret URL must never reach the log");
});

test("without HEARTBEAT_URL publishing works and sends no heartbeat", async () => {
  await api("/api/tweets/create", { text: "The live terminal shows every trade of the bot, wins and losses.", mode: "manual", topic: "promo" });
  const out = await api(`/api/tweets/${lastId()}/publish`, {}, "stayliquid", X_ENV);
  assert.equal(out.ok, true, out.error);
  assert.equal(heartbeats, 0);
});

test("rewriting pending tweets skips one that cannot be rewritten and does the rest", async () => {
  insertTweet({ text: "El bot de StayLiquid cerró una operación con ganancia para los que la copian", articleUrl: "stayliquid:trade:old2", topic: "trades" });
  insertTweet({ text: "Las entradas en los ETF de bitcoin suben otra vez según los datos del lunes", articleUrl: NEWS.link, topic: "crypto", summary: "Crypto funds saw inflows." });
  aiAnswers = ["Bitcoin ETF inflows keep rising this week as crypto funds add more."];
  const out = await api("/api/rewrite-pending");
  assert.equal(out.ok, true, out.error);
  assert.equal(out.done, 1);
  const news = rows(`SELECT text FROM tweets WHERE article_url='${NEWS.link}'`)[0];
  assert.match(news.text, /^Bitcoin ETF inflows/);
  const old = rows("SELECT text FROM tweets WHERE article_url='stayliquid:trade:old2'")[0];
  assert.match(old.text, /^El bot de StayLiquid/);
});
