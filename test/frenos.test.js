// The brakes every StayLiquid tweet goes through before it is queued or published.
import { test } from "node:test";
import assert from "node:assert/strict";
import { brakeProblems, stripBareDomains, hasLink, BrakeError } from "../src/frenos.js";

test("a text that breaks the brakes carries the text, the reasons and the note for Errores", () => {
  const error = new BrakeError("Copy the bot now", ["invita a copiar el bot («copy the bot»)"]);
  assert.ok(error instanceof Error);
  assert.equal(error.text, "Copy the bot now");
  assert.deepEqual(error.problems, ["invita a copiar el bot («copy the bot»)"]);
  assert.equal(error.message, "el texto rompe los frenos (invita a copiar el bot («copy the bot»))");
  assert.match(error.note, /^No se publica: invita a copiar el bot.*Edítalo o bórralo\.$/);
});

const blocked = [
  ["Copy the bot live on StayLiquid", /copy the bot/],
  ["Want in? copy the StayLiquid bot today", /copy the bot/],
  ["Copying the bot is easy", /copy the bot/],
  ["Copia el bot en StayLiquid", /copy the bot/],
  ["+42% in 3 hours. Copy it live on StayLiquid", /copy the bot/],
  ["Copy every trade with your own limits", /copy the bot/],
  ["Copy its trades in one click", /copy the bot/],
  ["Cópialo en directo en StayLiquid", /copy the bot/],
  ["Copy trade with StayLiquid today", /copy the bot/],
  ["copy our trades live", /copy the bot/],
  ["copy-trade the bot", /copy the bot/],
  ["Mirror the bot's trades", /copy the bot/],
  ["Copia nuestras operaciones", /copy the bot/],
  ["Auto Copy is live", /Auto Copy/],
  ["Non-custodial by design", /custodia/],
  ["We don't hold your funds", /never holds your funds/],
  ["StayLiquid does not touch your money", /never holds your funds/],
  ["Non-custodial: StayLiquid never holds your funds.", /never holds your funds/],
  ["StayLiquid never holds user funds", /never holds your funds/],
  ["StayLiquid nunca custodia tus fondos", /never holds your funds/],
  ["Guaranteed profits every week", /promesa/],
  ["Risk-free memecoin trading", /promesa/],
  ["Trade with zero risk", /promesa/],
  ["Opera sin riesgo", /promesa/],
  ["Easy money on Solana", /promesa/],
  ["Ganancias garantizadas", /promesa/],
  ["Check pump.fun for the chart", /dominio suelto/],
  ["More on stayliquid.tech", /dominio suelto/]
];

for (const [text, why] of blocked) {
  test(`blocks: ${text}`, () => {
    const problems = brakeProblems(text);
    assert.ok(problems.some(p => why.test(p)), `expected ${why} in ${JSON.stringify(problems)}`);
  });
}

const allowed = [
  "StayLiquid live terminal, last 24h: 5 trades closed, 3 in profit, 2 at a loss. Not investment advice.\nhttps://stayliquid.tech",
  "In the manual copy, each order is signed by the user in their own wallet.",
  "Bitcoin ETF flows turn positive as SOL reclaims $200.",
  "Past results don't predict future ones.",
  "Memecoins are volatile: you can lose what you put in.",
  "There is no risk of delisting, the exchange says.",
  "Deposits guaranteed by the FDIC stay safe, regulators say.",
  "Follow the bot live on the terminal"
];

for (const text of allowed) {
  test(`lets through: ${text.slice(0, 50)}`, () => {
    assert.deepEqual(brakeProblems(text), []);
  });
}

test("a full https link to the app is not a bare domain", () => {
  assert.deepEqual(brakeProblems("Watch it live\nhttps://stayliquid.tech"), []);
});

test("stripBareDomains still turns pump.fun into Pump fun and keeps real links", () => {
  assert.equal(stripBareDomains("New launch on pump.fun https://stayliquid.tech"), "New launch on Pump fun https://stayliquid.tech");
});

test("a missing space after a full stop is not a domain: «profit.Sol» keeps the word", () => {
  assert.equal(stripBareDomains("Took profit.Sol is up 4% today"), "Took profit. Sol is up 4% today");
  assert.equal(stripBareDomains("Big move.SOL leads the day"), "Big move. SOL leads the day");
  assert.deepEqual(brakeProblems(stripBareDomains("Took profit.Sol is up 4% today")), []);
});

test("a lowercase bare domain is still removed, and Pump.Fun is still Pump fun", () => {
  assert.equal(stripBareDomains("Trending on dexscreener.com now"), "Trending on Dexscreener now");
  assert.equal(stripBareDomains("New launch on Pump.Fun today"), "New launch on Pump fun today");
});

test("hasLink sees full links and bare domains", () => {
  assert.equal(hasLink("see https://stayliquid.tech"), true);
  assert.equal(hasLink("see x.com"), true);
  assert.equal(hasLink("no link here"), false);
});
