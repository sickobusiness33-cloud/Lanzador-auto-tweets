// Plantillas del bot de StayLiquid en X. Las aprueba una persona (Jorge, marketing) antes de que salgan.
// Reglas que siguen (regla 4 de la oficina de StayLiquid):
//   · nada de «copy the bot» ni de ganancias sueltas: el terminal en vivo, con ganancias y pérdidas;
//   · cada cifra con su fuente (el historial público del bot) y diciendo si es bruta o neta;
//   · nada de promesas de rentabilidad, de «sin riesgo» ni de consejo de inversión;
//   · de la custodia, solo lo cierto: en la copia manual, cada orden la firma el usuario en su wallet.
//
// Las cifras salen de stayliquid.tech/api/copy/history: el SOL de cada swap del bot, sin las comisiones
// de red ni la renta de Solana. Por eso el total se dice «gross (before network fees)».

const HOUR = 3600000;

// Resumen de TODAS las operaciones cerradas en la ventana, ganen o pierdan: el recuento y el total no filtran nada.
// Solo el mejor y el peor % dejan fuera las compras de menos de minSol (en las dos direcciones): con una compra
// diminuta el % no dice nada. Cuántas se dejaron fuera queda en los hechos del panel.
export function summarizeCloses(closes, { now = Date.now(), windowHours = 24, minSol = 0 } = {}) {
  const since = now - windowHours * HOUR;
  const inWindow = (closes || [])
    .filter(c => c.closeAt >= since && c.closeAt <= now && Number.isFinite(c.profit) && Number.isFinite(c.pct))
    .sort((a, b) => b.closeAt - a.closeAt);
  if (!inWindow.length) return null;
  const sized = inWindow.filter(c => c.cost >= minSol).map(c => c.pct);
  return {
    n: inWindow.length,
    wins: inWindow.filter(c => c.profit > 0).length,
    losses: inWindow.filter(c => c.profit < 0).length,
    flat: inWindow.filter(c => c.profit === 0).length,
    sumSol: inWindow.reduce((sum, c) => sum + c.profit, 0),
    bestPct: sized.length ? Math.max(...sized) : null,
    worstPct: sized.length ? Math.min(...sized) : null,
    leftOutOfRange: inWindow.length - sized.length,
    minSol,
    lastSig: inWindow[0].sig,
    lastPct: inWindow[0].pct,
    lastSol: inWindow[0].profit,
    windowHours,
    until: now
  };
}

const signed = (value, digits, es) => {
  const fixed = Math.abs(value).toFixed(digits);
  const sign = Number(fixed) === 0 ? "" : value > 0 ? "+" : "-";
  return sign + (es ? fixed.replace(".", ",") : fixed);
};
const pct = (value, es) => `${signed(value, 1, es)}${es ? " %" : "%"}`;
const sol = (value, es) => signed(value, 3, es);

// La hora a la que se calcularon las cifras: el tweet puede salir más tarde y sigue siendo cierto.
const hhmm = ms => new Date(ms).toISOString().slice(11, 16);
const hasRange = stats => stats.bestPct !== null && stats.bestPct !== undefined;

// El tweet del terminal en vivo (sin el enlace: el bot lo añade en otra línea y es la fuente).
export function terminalTweet(stats, { language = "en" } = {}) {
  const es = language === "es";
  const h = stats.windowHours || 24;
  const at = hhmm(stats.until ?? Date.now());
  if (es) {
    const head = `StayLiquid en vivo, ${h} h hasta ${at} UTC:`;
    const tail = "Fuente: historial público del bot. No es consejo de inversión.";
    if (stats.n === 1) {
      const how = stats.lastSol > 0 ? "con ganancia" : stats.lastSol < 0 ? "con pérdida" : "a cero";
      return `${head} 1 operación cerrada ${how}: ${pct(stats.lastPct, true)} (${sol(stats.lastSol, true)} SOL, bruto sin comisiones de red). ${tail}`;
    }
    const counts = [`${stats.wins} ${stats.wins === 1 ? "gana" : "ganan"}`, `${stats.losses} ${stats.losses === 1 ? "pierde" : "pierden"}`];
    if (stats.flat) counts.push(`${stats.flat} a cero`);
    const range = hasRange(stats) ? ` Mejor ${pct(stats.bestPct, true)}, peor ${pct(stats.worstPct, true)}.` : "";
    return `${head} ${stats.n} operaciones cerradas (${counts.join(", ")}). ` +
      `Total ${sol(stats.sumSol, true)} SOL, bruto sin comisiones de red.${range} ${tail}`;
  }
  const head = `StayLiquid live terminal, ${h}h to ${at} UTC:`;
  const tail = "Source: the bot's public trade history. Not investment advice.";
  if (stats.n === 1) {
    const how = stats.lastSol > 0 ? "in profit" : stats.lastSol < 0 ? "at a loss" : "flat";
    return `${head} 1 trade closed ${how}: ${pct(stats.lastPct)} (${sol(stats.lastSol)} SOL, gross: before network fees). ${tail}`;
  }
  const flat = stats.flat ? `, ${stats.flat} flat` : "";
  const range = hasRange(stats) ? ` Best ${pct(stats.bestPct)}, worst ${pct(stats.worstPct)}.` : "";
  return `${head} ${stats.n} trades closed, ${stats.wins} in profit, ${stats.losses} at a loss${flat}. ` +
    `Total ${sol(stats.sumSol)} SOL, gross (before network fees).${range} ${tail}`;
}

// Lo que el panel enseña junto al tweet, y lo que hace falta para rehacerlo (la línea «stats:»).
export function terminalFacts(stats) {
  return [
    `Live terminal, ${stats.windowHours}h to ${hhmm(stats.until ?? Date.now())} UTC: ${stats.n} closed trades (${stats.wins} in profit, ${stats.losses} at a loss, ${stats.flat || 0} flat)`,
    `Total ${sol(stats.sumSol)} SOL, gross: swap amounts before Solana network fees, every closed trade counted`,
    hasRange(stats)
      ? `Best ${pct(stats.bestPct)}, worst ${pct(stats.worstPct)}; ${stats.leftOutOfRange || 0} trade(s) below ${stats.minSol} SOL left out of best and worst only`
      : `No best or worst: every trade was below ${stats.minSol} SOL`,
    "Source: the bot's public trade history (stayliquid.tech/api/copy/history)",
    `stats: ${JSON.stringify(stats)}`
  ];
}

// Lee la línea «stats:» de los hechos guardados de un tweet del terminal.
export function statsFromFacts(summary) {
  const line = String(summary || "").split("\n").find(l => l.startsWith("stats: "));
  if (!line) return null;
  try { return JSON.parse(line.slice(7)); } catch { return null; }
}

export const PROMO_ANGLES = [
  "Explain what StayLiquid is in one punchy line and invite people to watch the bot trade live on the terminal.",
  "Mention that every buy and sell of the bot appears on the live terminal, wins and losses, fully transparent.",
  "Explain how the manual copy works: each order is signed by the user in their own wallet.",
  "Invite Solana memecoin traders to watch the live terminal and judge the bot by its full public record, losses included."
];

export function promoFacts({ angle, recent = [] }) {
  return [
    "StayLiquid is a live terminal for Solana memecoins: every buy and sell of the StayLiquid trading bot appears on-chain, in real time.",
    "The terminal shows every trade of the bot, wins and losses, not only the good ones.",
    "In the manual copy, each order is signed by the user in their own wallet.",
    "Memecoins are very volatile: people can lose what they put in.",
    `Angle for this tweet: ${angle}`,
    recent.length ? `Do NOT repeat these previous promo tweets: ${recent.join(" || ").slice(0, 900)}` : ""
  ].filter(Boolean);
}

// Reglas del prompt para todo lo que escribe la IA en la cuenta de StayLiquid (promo y noticias).
export const SL_PROMPT_RULES = [
  "- Voice: confident crypto-native trader, punchy and fun but credible. At most one emoji.",
  "- The only brand you mention is StayLiquid. Never mention other platforms, exchanges, launchpads or wallets (no pump.fun, Pump fun, Raydium, Jupiter, Phantom, etc.).",
  "- Never promise profits or returns, never say or suggest that it is free of risk, and never present anything as investment advice.",
  "- Never invite people to copy the bot or its trades, and never cite profit figures or single winning trades.",
  "- About custody, say only what the facts say."
];
