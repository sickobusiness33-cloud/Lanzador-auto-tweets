// Quién escribe los tweets: Claude (API de Anthropic) o Workers AI, elegido por bot en Ajustes.
// Si el bot está en Claude pero falta ANTHROPIC_API_KEY, Claude falla, rechaza o no queda crédito,
// el tweet lo escribe Workers AI y se devuelve el motivo para dejar una línea en la Actividad del panel.

import Anthropic from "@anthropic-ai/sdk";

export const CLAUDE_DEFAULT_MODEL = "claude-opus-5-5";
// Opus 5.5 siempre razona: el esfuerzo bajo lo mantiene corto, y max_tokens deja sitio al razonamiento
// además del tweet (solo se paga lo que se usa).
export const CLAUDE_MAX_TOKENS = 16000;
// 30 s y un reintento: con Claude caído, una llamada no pasa de ~1 min y el resto de la tanda va directo a Workers AI.
const CLAUDE_TIMEOUT_MS = 30000;

export const SYSTEM_PROMPT = "You are the social media editor of a crypto and financial news brand. You are rigorous and concise.";

export const PROVIDERS = ["workers-ai", "claude"];

export function isClaudeModel(value) {
  return /^claude-[a-z0-9]+(?:-[a-z0-9.]+)*$/.test(String(value || ""));
}

export function chooseProvider(cfg, env) {
  if (cfg?.aiProvider !== "claude") return { provider: "workers-ai", reason: null };
  if (!env?.ANTHROPIC_API_KEY) return { provider: "workers-ai", reason: "falta el secreto ANTHROPIC_API_KEY" };
  return { provider: "claude", reason: null };
}

export function makeClaudeClient(env) {
  // Un solo reintento: la vuelta a Workers AI es la red de seguridad, y la alarma del bot no debe colgarse.
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: CLAUDE_TIMEOUT_MS, maxRetries: 1 });
}

class ClaudeFallback extends Error {}

export async function askClaude(client, model, prompt) {
  const response = await client.beta.messages.create({
    model,
    max_tokens: CLAUDE_MAX_TOKENS,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",                     // si Claude rechaza, el servidor prueba con el modelo de respaldo
    output_config: { effort: "low" },
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: prompt }]
  });
  if (response.stop_reason === "refusal") {
    const category = response.stop_details?.category;
    throw new ClaudeFallback(`Claude lo rechazó${category ? ` (${category})` : ""}`);
  }
  if (response.stop_reason === "max_tokens") throw new ClaudeFallback("respuesta de Claude cortada por max_tokens");
  const text = (response.content || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
  if (!text) throw new ClaudeFallback(`respuesta vacía de Claude (${response.stop_reason})`);
  // Con fallbacks del servidor puede responder otro modelo: response.model dice cuál fue.
  return { text, model: response.model || model };
}

// El motivo, en palabras del panel. Por tipo y estado del error, nunca por su mensaje.
export function describeClaudeError(error) {
  if (error instanceof ClaudeFallback) return error.message;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "Claude tardó demasiado en responder";
  if (error instanceof Anthropic.APIConnectionError) return "sin conexión con Claude";
  if (error instanceof Anthropic.APIError) {
    if (error.status === 402 || error.type === "billing_error") return "sin crédito en la Consola de Anthropic";
    if (error.status === 401) return "la clave de Claude no es válida";
    if (error.status === 403) return "la clave de Claude no tiene permiso";
    if (error.status === 404) return "el modelo de Claude no existe o no está disponible";
    if (error.status === 429) {
      return error instanceof Anthropic.EnforcedSpendLimitReachedError || error.errorCode === "enforced_spend_limit_reached"
        ? "tope de gasto del mes alcanzado"
        : "límite de peticiones de Claude";
    }
    if (error.status >= 500) return "Claude no está disponible ahora";
    return `Claude devolvió el error ${error.status}`;
  }
  return "error inesperado al llamar a Claude";
}

export async function askWorkersAI(env, model, prompt, maxTokens) {
  if (!env?.AI) throw new Error("Falta el binding de Workers AI (AI).");
  const result = await env.AI.run(model, {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: prompt }
    ],
    max_tokens: maxTokens
  });
  return extractAIText(result);
}

export function extractAIText(result) {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return "";
  const choice = result.choices?.[0];
  if (choice) return choice.message?.content || choice.text || "";
  if (typeof result.response === "string") return result.response;
  if (typeof result.output_text === "string") return result.output_text;
  return "";
}

// Escribe con el proveedor del bot. Devuelve { text, provider, model, fallback }: model es el que respondió;
// fallback es el motivo
// por el que no escribió Claude cuando el bot estaba en Claude (null si no hubo vuelta).
// state: un objeto compartido por una tanda. Si Claude falla por la API o la red, el resto de la tanda
// no lo vuelve a intentar (un rechazo o una respuesta vacía son de un texto concreto y no cuentan).
export async function writeWithAI({ env, cfg, prompt, maxTokens, makeClient = makeClaudeClient, state = {} }) {
  const choice = chooseProvider(cfg, env);
  let fallback = choice.reason;
  if (choice.provider === "claude" && state.claudeDown) {
    fallback = state.claudeDown;
  } else if (choice.provider === "claude") {
    try {
      const { text, model } = await askClaude(makeClient(env), cfg.claudeModel || CLAUDE_DEFAULT_MODEL, prompt);
      return { text, provider: "claude", model, fallback: null };
    } catch (error) {
      fallback = describeClaudeError(error);
      if (!(error instanceof ClaudeFallback)) state.claudeDown = fallback;
    }
  }
  const text = await askWorkersAI(env, cfg.model, prompt, maxTokens);
  return { text, provider: "workers-ai", model: cfg.model, fallback };
}
