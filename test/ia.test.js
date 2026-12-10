// Which AI writes the tweets, and the fallback to Workers AI. Claude is a fake client: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { chooseProvider, writeWithAI, isClaudeModel, makeClaudeClient, CLAUDE_DEFAULT_MODEL } from "../src/ia.js";

const KEY_ENV = { ANTHROPIC_API_KEY: "test-key-not-real" };

// Workers AI binding double: records the calls and answers like @cf models do.
function fakeWorkersAI(text = "Written by Workers AI for the test.") {
  const calls = [];
  return { calls, run: async (model, input) => { calls.push({ model, input }); return { response: text }; } };
}

// Claude client double with the shape of the SDK: client.beta.messages.create(params).
function fakeClaude(reply) {
  const calls = [];
  const client = {
    beta: { messages: { create: async params => { calls.push(params); return typeof reply === "function" ? reply(params) : reply; } } }
  };
  return { calls, client, make: () => client };
}

const ok = text => ({ stop_reason: "end_turn", stop_details: null, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] });

function apiError(status, type, details) {
  return Anthropic.APIError.generate(status, { type: "error", error: { type, message: "test", ...(details ? { details } : {}) } }, "test", new Headers());
}

const cfg = (over = {}) => ({ aiProvider: "claude", claudeModel: CLAUDE_DEFAULT_MODEL, model: "@cf/zai-org/glm-4.7-flash", ...over });

test("the default Claude model is Opus 5.5", () => {
  assert.equal(CLAUDE_DEFAULT_MODEL, "claude-opus-5-5");
});

test("provider workers-ai is used when the bot is set to workers-ai, with no fallback note", () => {
  assert.deepEqual(chooseProvider(cfg({ aiProvider: "workers-ai" }), KEY_ENV), { provider: "workers-ai", reason: null });
});

test("provider claude without ANTHROPIC_API_KEY falls back to workers-ai and says why", () => {
  const choice = chooseProvider(cfg(), {});
  assert.equal(choice.provider, "workers-ai");
  assert.match(choice.reason, /ANTHROPIC_API_KEY/);
});

test("provider claude with the key uses claude", () => {
  assert.deepEqual(chooseProvider(cfg(), KEY_ENV), { provider: "claude", reason: null });
});

test("Claude writes the tweet: Opus 5.5, low effort, server fallbacks and room for thinking", async () => {
  const ai = fakeWorkersAI();
  const claude = fakeClaude(ok("Written by Claude for the test."));
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: ai }, cfg: cfg(), prompt: "Write one tweet.", maxTokens: 2000, makeClient: claude.make });
  assert.deepEqual(out, { text: "Written by Claude for the test.", provider: "claude", model: "claude-opus-5-5", fallback: null });
  assert.equal(ai.calls.length, 0);
  const p = claude.calls[0];
  assert.equal(p.model, "claude-opus-5-5");
  assert.deepEqual(p.output_config, { effort: "low" });
  assert.equal(p.fallbacks, "default");
  assert.ok(p.betas.includes("server-side-fallback-2026-07-01"));
  assert.ok(p.max_tokens >= 8000, `max_tokens ${p.max_tokens} leaves no room for thinking`);
  assert.equal(p.thinking, undefined, "Opus 5.5 rejects disabled thinking: leave it out");
  assert.equal(typeof p.system, "string");
  assert.deepEqual(p.messages, [{ role: "user", content: "Write one tweet." }]);
});

test("the model that answered is reported, not the one asked for (server fallbacks can switch it)", async () => {
  const claude = fakeClaude({ ...ok("Written by the fallback model."), model: "claude-sonnet-5-5" });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(claude.calls[0].model, "claude-opus-5-5");
  assert.equal(out.model, "claude-sonnet-5-5");
});

test("without a model in the answer, the model asked for is reported", async () => {
  const claude = fakeClaude(ok("No model field in this answer."));
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.model, "claude-opus-5-5");
});

test("when Workers AI writes, its model from Ajustes is reported", async () => {
  const out = await writeWithAI({ env: { AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000 });
  assert.equal(out.provider, "workers-ai");
  assert.equal(out.model, "@cf/zai-org/glm-4.7-flash");
});

test("the bot's Claude model setting is used", async () => {
  const claude = fakeClaude(ok("Written by another Claude model."));
  await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg({ claudeModel: "claude-sonnet-5-5" }), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(claude.calls[0].model, "claude-sonnet-5-5");
});

test("a Claude refusal falls back to Workers AI with a note", async () => {
  const ai = fakeWorkersAI();
  const claude = fakeClaude({ stop_reason: "refusal", stop_details: { type: "refusal", category: null }, content: [] });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: ai }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.equal(out.text, "Written by Workers AI for the test.");
  assert.match(out.fallback, /rechaz/i);
  assert.equal(ai.calls[0].model, "@cf/zai-org/glm-4.7-flash");
});

test("an empty Claude answer falls back to Workers AI", async () => {
  const claude = fakeClaude({ stop_reason: "end_turn", stop_details: null, content: [{ type: "thinking", thinking: "" }] });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /vac/i);
});

test("no credit left (402 billing_error) falls back to Workers AI", async () => {
  const claude = fakeClaude(() => { throw apiError(402, "billing_error"); });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /crédito/);
});

test("the monthly spend cap (429 enforced_spend_limit_reached) falls back and says so", async () => {
  const claude = fakeClaude(() => { throw apiError(429, "rate_limit_error", { error_code: "enforced_spend_limit_reached" }); });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /tope de gasto/);
});

test("a bad key (401) falls back to Workers AI", async () => {
  const claude = fakeClaude(() => { throw apiError(401, "authentication_error"); });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /clave/);
});

test("a network failure falls back to Workers AI", async () => {
  const claude = fakeClaude(() => { throw new Anthropic.APIConnectionError({ message: "offline" }); });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /conexión/);
});

test("without the key Claude is never called", async () => {
  const claude = fakeClaude(ok("should not be used"));
  const out = await writeWithAI({ env: { AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(claude.calls.length, 0);
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /ANTHROPIC_API_KEY/);
});

test("provider workers-ai never calls Claude even with the key", async () => {
  const claude = fakeClaude(ok("should not be used"));
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg({ aiProvider: "workers-ai" }), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(claude.calls.length, 0);
  assert.deepEqual(out, { text: "Written by Workers AI for the test.", provider: "workers-ai", model: "@cf/zai-org/glm-4.7-flash", fallback: null });
});

test("if Workers AI also fails, the error is raised", async () => {
  const claude = fakeClaude(() => { throw apiError(500, "api_error"); });
  const env = { ...KEY_ENV, AI: { run: async () => { throw new Error("workers ai down"); } } };
  await assert.rejects(writeWithAI({ env, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make }), /workers ai down/);
});

test("the real SDK sends the beta header, the fallbacks and low effort over the wire", async () => {
  const sent = [];
  const fakeFetch = async (url, init) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
      content: [{ type: "text", text: "Written by the real SDK path." }],
      stop_reason: "end_turn", stop_details: null, usage: { input_tokens: 10, output_tokens: 5 }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const makeClient = env => new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, fetch: fakeFetch, maxRetries: 0 });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient });
  assert.equal(out.provider, "claude");
  assert.equal(out.text, "Written by the real SDK path.");
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/v1\/messages/);
  assert.match(sent[0].headers.get("anthropic-beta") || "", /server-side-fallback-2026-07-01/);
  assert.equal(sent[0].body.fallbacks, "default");
  assert.deepEqual(sent[0].body.output_config, { effort: "low" });
  assert.equal(sent[0].body.betas, undefined, "betas travel as a header, not in the body");
});

test("once Claude fails in a batch, the rest of the batch goes straight to Workers AI", async () => {
  const claude = fakeClaude(() => { throw apiError(500, "api_error"); });
  const state = {};
  const env = { ...KEY_ENV, AI: fakeWorkersAI() };
  const first = await writeWithAI({ env, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make, state });
  const second = await writeWithAI({ env, cfg: cfg(), prompt: "y", maxTokens: 2000, makeClient: claude.make, state });
  assert.equal(claude.calls.length, 1);
  assert.equal(first.provider, "workers-ai");
  assert.equal(second.provider, "workers-ai");
  assert.match(second.fallback, /no está disponible/);
});

test("a refusal is about one text: the next one still tries Claude", async () => {
  let n = 0;
  const claude = fakeClaude(() => (++n === 1 ? { stop_reason: "refusal", stop_details: null, content: [] } : ok("Second text by Claude.")));
  const state = {};
  const env = { ...KEY_ENV, AI: fakeWorkersAI() };
  await writeWithAI({ env, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make, state });
  const second = await writeWithAI({ env, cfg: cfg(), prompt: "y", maxTokens: 2000, makeClient: claude.make, state });
  assert.equal(claude.calls.length, 2);
  assert.equal(second.provider, "claude");
});

test("a text cut by max_tokens is not used", async () => {
  const claude = fakeClaude({ stop_reason: "max_tokens", stop_details: null, content: [{ type: "text", text: "Half a twe" }] });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.equal(out.provider, "workers-ai");
  assert.match(out.fallback, /cortad/);
});

test("a Claude timeout says so", async () => {
  const claude = fakeClaude(() => { throw new Anthropic.APIConnectionTimeoutError(); });
  const out = await writeWithAI({ env: { ...KEY_ENV, AI: fakeWorkersAI() }, cfg: cfg(), prompt: "x", maxTokens: 2000, makeClient: claude.make });
  assert.match(out.fallback, /tardó/);
});

test("the Claude client waits at most 30 s per try", () => {
  const client = makeClaudeClient({ ANTHROPIC_API_KEY: "test-key-not-real" });
  assert.ok(client.timeout <= 30000, `timeout ${client.timeout}`);
  assert.ok(client.maxRetries <= 1);
});

test("only well-formed Claude model ids are accepted in the panel", () => {
  assert.equal(isClaudeModel("claude-opus-5-5"), true);
  assert.equal(isClaudeModel("claude-sonnet-5-5"), true);
  assert.equal(isClaudeModel("@cf/zai-org/glm-4.7-flash"), false);
  assert.equal(isClaudeModel("claude-opus-5-5; rm"), false);
  assert.equal(isClaudeModel("gpt-5"), false);
});
