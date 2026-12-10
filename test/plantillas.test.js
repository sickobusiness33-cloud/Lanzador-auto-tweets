// The StayLiquid templates: the live terminal (wins and losses, with source and gross/net) and the promo facts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeCloses, terminalTweet, terminalFacts, promoFacts, PROMO_ANGLES, SL_PROMPT_RULES } from "../src/plantillas.js";
import { brakeProblems } from "../src/frenos.js";

const H = 3600000;
const NOW = Date.parse("2026-12-09T12:00:00Z");
const close = (sig, pct, cost, hoursAgo) => ({ sig, cost, proceeds: cost * (1 + pct / 100), profit: cost * pct / 100, pct, openAt: NOW - (hoursAgo + 1) * H, closeAt: NOW - hoursAgo * H });

const closes = [
  close("a", 38.2, 0.5, 2),
  close("b", -21.5, 0.4, 3),
  close("c", 12, 1, 5),
  close("d", -60, 0.3, 30),     // older than 24 h: out
  close("e", 400, 0.05, 1)      // below the minimum size: out
];

// X counts a link as 23 characters; the link goes on its own line.
const withLinkLength = text => [...text].length + 1 + 23;

test("the summary counts every trade closed in the last 24 h, small ones included", () => {
  const s = summarizeCloses(closes, { now: NOW, windowHours: 24, minSol: 0.2 });
  assert.equal(s.n, 4);
  assert.equal(s.wins, 3);
  assert.equal(s.losses, 1);
  assert.equal(s.flat, 0);
  assert.equal(s.lastSig, "e");
  assert.ok(Math.abs(s.sumSol - (0.191 - 0.086 + 0.12 + 0.2)) < 1e-9);
  assert.equal(s.until, NOW);
});

test("best and worst leave out trades below the minimum size, in both directions, and say how many", () => {
  const s = summarizeCloses([...closes, close("f", -90, 0.01, 4)], { now: NOW, windowHours: 24, minSol: 0.2 });
  assert.equal(s.bestPct, 38.2, "the +400% dust trade is not the best");
  assert.equal(s.worstPct, -21.5, "the -90% dust trade is not the worst");
  assert.equal(s.leftOutOfRange, 2);
  assert.match(terminalFacts(s).join("\n"), /2 .*below 0\.2 SOL/);
});

test("trades at exactly zero are counted as flat", () => {
  const s = summarizeCloses([close("a", 10, 1, 1), close("b", 0, 1, 2), close("c", -5, 1, 3)], { now: NOW, windowHours: 24, minSol: 0.2 });
  assert.equal(s.flat, 1);
  assert.match(terminalTweet(s, { language: "en" }), /1 flat/);
});

test("the tweet anchors the window to the time it was computed, so it stays true if it goes out later", () => {
  const s = summarizeCloses(closes, { now: NOW, windowHours: 24, minSol: 0.2 });
  assert.match(terminalTweet(s, { language: "en" }), /24h to 12:00 UTC/);
  assert.match(terminalTweet(s, { language: "es" }), /24 h hasta 12:00 UTC/);
});

test("with only small trades the tweet has no best or worst", () => {
  const s = summarizeCloses([close("a", 30, 0.05, 1), close("b", -10, 0.05, 2)], { now: NOW, windowHours: 24, minSol: 0.2 });
  assert.equal(s.bestPct, null);
  const t = terminalTweet(s, { language: "en" });
  assert.doesNotMatch(t, /Best|worst/);
  assert.match(t, /2 trades closed/);
});

test("no closed trades in the window: no summary", () => {
  assert.equal(summarizeCloses([close("d", 50, 1, 40)], { now: NOW, windowHours: 24, minSol: 0.2 }), null);
});

test("the terminal tweet shows wins and losses, says gross and gives the source", () => {
  const s = summarizeCloses(closes, { now: NOW, windowHours: 24, minSol: 0.2 });
  const t = terminalTweet(s, { language: "en" });
  assert.match(t, /3 in profit/);
  assert.match(t, /1 at a loss/);
  assert.match(t, /gross/i);
  assert.match(t, /network fees/i);
  assert.match(t, /source/i);
  assert.match(t, /public trade history/i);
  assert.match(t, /not investment advice/i);
  assert.match(t, /-21\.5%/);
  assert.doesNotMatch(t, /copy/i);
});

test("a run of only wins still states the losses (zero)", () => {
  const s = summarizeCloses([close("a", 20, 1, 1), close("b", 30, 1, 2)], { now: NOW, windowHours: 24, minSol: 0.2 });
  assert.match(terminalTweet(s, { language: "en" }), /0 at a loss/);
});

test("a single trade reads naturally and still says gross and source", () => {
  const s = summarizeCloses([close("a", -8, 1, 1)], { now: NOW, windowHours: 24, minSol: 0.2 });
  const t = terminalTweet(s, { language: "en" });
  assert.match(t, /1 trade closed/);
  assert.match(t, /-8\.0%/);
  assert.match(t, /gross/i);
  assert.match(t, /source/i);
});

test("the Spanish terminal tweet says bruto and gives the source", () => {
  const s = summarizeCloses(closes, { now: NOW, windowHours: 24, minSol: 0.2 });
  const t = terminalTweet(s, { language: "es" });
  assert.match(t, /1 pierde/);
  assert.match(t, /bruto/);
  assert.match(t, /Fuente/);
  assert.match(t, /No es consejo de inversión/);
});

test("the terminal tweet fits in X with its link, even with extreme numbers", () => {
  const big = { n: 999, wins: 500, losses: 490, flat: 9, sumSol: -12345.678, bestPct: 4999.9, worstPct: -100, lastSig: "z", windowHours: 168, until: NOW };
  for (const language of ["en", "es"]) {
    const t = terminalTweet(big, { language });
    assert.ok(withLinkLength(t) <= 280, `${language}: ${withLinkLength(t)} > 280: ${t}`);
  }
});

test("terminal tweets pass the brakes in both languages", () => {
  const s = summarizeCloses(closes, { now: NOW, windowHours: 24, minSol: 0.2 });
  for (const language of ["en", "es"]) assert.deepEqual(brakeProblems(terminalTweet(s, { language })), []);
});

test("the terminal facts keep gross and source for the panel", () => {
  const s = summarizeCloses(closes, { now: NOW, windowHours: 24, minSol: 0.2 });
  const facts = terminalFacts(s).join("\n");
  assert.match(facts, /gross/i);
  assert.match(facts, /source/i);
});

test("the promo facts no longer say StayLiquid never holds your funds, and say the true custody line", () => {
  for (const angle of PROMO_ANGLES) {
    const facts = promoFacts({ angle, recent: [] }).join("\n");
    assert.doesNotMatch(facts, /never holds/i);
    assert.doesNotMatch(facts, /copy the bot/i);
    assert.doesNotMatch(facts, /best trade/i);
    assert.match(facts, /in the manual copy, each order is signed by the user in their own wallet/i);
  }
});

test("no promo angle invites people to copy or cites profit figures", () => {
  for (const angle of PROMO_ANGLES) {
    assert.doesNotMatch(angle, /\bcopy (it|the bot|each trade)\b/i);
    assert.doesNotMatch(angle, /best trade|profit/i);
    assert.deepEqual(brakeProblems(angle), []);
  }
});

test("the prompt rules forbid copy invitations, promises and advice", () => {
  const rules = SL_PROMPT_RULES.join("\n");
  assert.match(rules, /never invite people to copy/i);
  assert.match(rules, /never promise profits/i);
  assert.match(rules, /investment advice/i);
  assert.doesNotMatch(rules, /guarantee/i, "the word guarantee in the prompt makes the model echo it");
});
