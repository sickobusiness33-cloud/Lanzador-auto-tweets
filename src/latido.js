// Latido: después de cada tweet publicado, un GET a la URL del secreto HEARTBEAT_URL (un heartbeat de Better Stack).
// Si el bot deja de publicar (presupuesto, créditos de X, la IA...), el latido deja de llegar y Better Stack avisa.
// Nunca lanza un error: un latido que falla no puede romper la publicación.

export async function sendHeartbeat(env, { fetchFn = fetch, timeoutMs = 5000 } = {}) {
  const url = env?.HEARTBEAT_URL;
  if (!url) return { sent: false, reason: "sin HEARTBEAT_URL" };
  if (!/^https:\/\//i.test(String(url))) return { sent: false, reason: "HEARTBEAT_URL no es https" };
  try {
    const response = await fetchFn(String(url), { method: "GET", signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel().catch(() => {});
    return { sent: response.ok, status: response.status };
  } catch (error) {
    // Solo el tipo de error: el mensaje podría llevar la URL, que es secreta.
    return { sent: false, reason: error?.name === "TimeoutError" ? "sin respuesta a tiempo" : `error de red (${error?.name || "Error"})` };
  }
}
