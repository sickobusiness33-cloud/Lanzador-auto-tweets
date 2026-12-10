// The heartbeat to Better Stack after each published tweet. fetch is a fake: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sendHeartbeat } from "../src/latido.js";

function fakeFetch(answer) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); if (answer instanceof Error) throw answer; return answer; };
  return { calls, fn };
}

const URL_OK = "https://uptime.betterstack.com/api/v1/heartbeat/test-not-real";

test("without HEARTBEAT_URL nothing is sent", async () => {
  const f = fakeFetch(new Response("ok"));
  const out = await sendHeartbeat({}, { fetchFn: f.fn });
  assert.equal(f.calls.length, 0);
  assert.equal(out.sent, false);
});

test("with HEARTBEAT_URL a GET goes out with a timeout signal", async () => {
  const f = fakeFetch(new Response("ok", { status: 200 }));
  const out = await sendHeartbeat({ HEARTBEAT_URL: URL_OK }, { fetchFn: f.fn, timeoutMs: 5000 });
  assert.equal(out.sent, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, URL_OK);
  assert.equal(f.calls[0].init.method, "GET");
  assert.ok(f.calls[0].init.signal instanceof AbortSignal);
});

test("a failing heartbeat never throws", async () => {
  const f = fakeFetch(new Error("network down"));
  const out = await sendHeartbeat({ HEARTBEAT_URL: URL_OK }, { fetchFn: f.fn });
  assert.equal(out.sent, false);
  assert.match(out.reason, /Error/);
});

test("the reason never carries the error message (it could hold the secret URL)", async () => {
  const f = fakeFetch(new TypeError(`fetch failed for ${URL_OK}`));
  const out = await sendHeartbeat({ HEARTBEAT_URL: URL_OK }, { fetchFn: f.fn });
  assert.equal(out.sent, false);
  assert.doesNotMatch(out.reason, /https|betterstack|test-not-real/);
});

test("an HTTP error from the heartbeat counts as not sent", async () => {
  const f = fakeFetch(new Response("no", { status: 500 }));
  const out = await sendHeartbeat({ HEARTBEAT_URL: URL_OK }, { fetchFn: f.fn });
  assert.equal(out.sent, false);
  assert.equal(out.status, 500);
});

test("a heartbeat URL that is not https is not called", async () => {
  const f = fakeFetch(new Response("ok"));
  const out = await sendHeartbeat({ HEARTBEAT_URL: "http://example.test/hb" }, { fetchFn: f.fn });
  assert.equal(f.calls.length, 0);
  assert.equal(out.sent, false);
});

test("the timeout really aborts a heartbeat that hangs", async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  // Node does not keep the process alive for AbortSignal.timeout; a Worker request does. Hold the loop open.
  const keepAlive = setTimeout(() => {}, 2000);
  const out = await sendHeartbeat({ HEARTBEAT_URL: URL_OK }, { fetchFn: hang, timeoutMs: 50 });
  clearTimeout(keepAlive);
  assert.equal(out.sent, false);
  assert.match(out.reason, /a tiempo/);
});
