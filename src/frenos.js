// Frenos de los tweets de StayLiquid (regla 4 de la oficina de StayLiquid).
// Un tweet que los rompe no se pone en cola ni se publica: va a errores con el motivo.
// Las plantillas y el prompt ya los evitan; esto es la red de seguridad, también para tweets viejos de la cola.

// X convierte en enlace cualquier dominio aunque no lleve https:// (pump.fun, x.com...), y eso lo cobra como enlace.
export const BARE_DOMAIN = /(^|[^\w@/.-])((?:[a-z0-9-]+\.)+(?:com|net|org|io|fun|tech|xyz|app|ai|co|dev|gg|so|me|finance|money|exchange|trade|news|info|tv|ly|to|sh|us|uk|es|cc|pro|bot|lol|meme|sol|wtf))(?![\w-])/gi;

const withoutUrls = text => String(text).replace(/https?:\/\/\S+/gi, " ");

export function hasLink(text) {
  return /https?:\/\/\S+/i.test(text) || new RegExp(BARE_DOMAIN.source, "i").test(withoutUrls(text));
}

// Quita los dominios sueltos que escribe la IA (pump.fun → Pump fun) para que X no los convierta en enlace.
// Los enlaces completos (https://...) que pone el bot a propósito se respetan.
export function stripBareDomains(text) {
  return String(text).split(/(https?:\/\/\S+)/i).map((part, i) => i % 2 ? part : part.replace(BARE_DOMAIN, (_, pre, domain) => {
    if (/^pump\.fun$/i.test(domain)) return `${pre}Pump fun`;
    if (/^stayliquid\./i.test(domain)) return `${pre}StayLiquid`;
    // «profit.Sol»: falta el espacio tras un punto, no es un dominio. Se pone el espacio y se guarda la palabra.
    const dot = domain.lastIndexOf(".");
    if (/^[A-Z]/.test(domain.slice(dot + 1))) return `${pre}${stripBareDomains(domain.slice(0, dot))}. ${domain.slice(dot + 1)}`;
    const name = domain.split(".")[0];
    return pre + name.charAt(0).toUpperCase() + name.slice(1);
  })).join("");
}

const RULES = [
  {
    why: "invita a copiar el bot («copy the bot»)",
    patterns: [
      /\bcop(?:y|ies|ying)\s+(?:the\s+|our\s+|this\s+)?(?:stayliquid\s+)?(?:trading\s+)?bot\b/i,
      /\bcopy(?:ing)?\s+(?:it|them|its\s+trades?|every\s+trade|each\s+trade|the\s+trades?|its\s+moves|our\s+trades?|my\s+trades?)\b/i,
      /\bcopy[\s-]?trad(?:e|es|ed|ing|er|ers)\b/i,
      /\bmirror(?:ing)?\s+(?:the|our)\s+(?:stayliquid\s+)?bot\b/i,
      /\bcopi(?:a|ar|ad|en|ando)\s+(?:el|al)\s+(?:bot|robot)\b/i,
      /\bc[oó]pia(?:lo|los|la|las)\b/i,
      /\bcopi(?:a|ar|ad|en)\s+(?:sus|cada|nuestras|las)\s+operaci[oó]n(?:es)?\b/i
    ]
  },
  {
    why: "promociona el Auto Copy (regla 3: no se promociona)",
    patterns: [/\bauto[\s-]?cop(?:y|ia)\b/i]
  },
  {
    why: "dice que StayLiquid nunca tiene tus fondos («never holds your funds», «non-custodial»), y hay una parte que los custodia",
    patterns: [
      /\b(?:never|don'?t|do\s+not|doesn'?t|does\s+not|won'?t|will\s+not)\s+(?:holds?|have|has|touch(?:es)?|custod(?:y|ies)|keeps?)\s+(?:your|users?'?|user's|the|any)\s+(?:funds|money|crypto|coins|sol)\b/i,
      /\bnon[\s-]?custodial\b/i,
      /\bno\s+custodia\b/i,
      /\bnunca\s+(?:custodia|tiene|toca|guarda)\s+(?:tus|sus|los)\s+fondos\b/i
    ]
  },
  {
    why: "promesa de rentabilidad o de «sin riesgo»",
    patterns: [
      /\bguaranteed\s+(?:profits?|returns?|gains?|income|results?|money|wins?|yield)\b/i,
      /\bguarantee[sd]?\s+(?:profits?|returns?|gains?|income|results?)\b/i,
      /\b(?:profits?|returns?|gains?|income|results?)\s+(?:are\s+|is\s+)?guaranteed\b/i,
      /\brisk[\s-]?free\b/i,
      /\b(?:no|zero|without)\s+risk\b(?!\s+of\b)/i,
      /\b(?:easy|free)\s+money\b/i,
      /\bcan'?t\s+lose\b/i,
      /\bpassive\s+income\b/i,
      /\bsin\s+riesgo\b/i,
      /\bgarantizad[oa]s?\b/i,
      /\bdinero\s+f[aá]cil\b/i
    ]
  }
];

// Un texto de la IA que rompe los frenos. Lleva el texto para guardarlo en Errores: así su clave queda
// usada y la siguiente vuelta no vuelve a pagar a la IA por el mismo material.
export class BrakeError extends Error {
  constructor(text, problems) {
    super(`el texto rompe los frenos (${problems.join("; ")})`);
    this.text = text;
    this.problems = problems;
    this.note = `No se publica: ${problems.join("; ")}. Edítalo o bórralo.`;
  }
}

// Devuelve la lista de frenos que rompe el texto (vacía si ninguno).
export function brakeProblems(text) {
  const t = String(text || "");
  const problems = RULES.filter(r => r.patterns.some(re => re.test(t))).map(r => r.why);
  const bare = withoutUrls(t).match(new RegExp(BARE_DOMAIN.source, "gi"));
  if (bare) problems.push(`dominio suelto: ${bare.map(d => d.trim()).join(", ")}`);
  return problems;
}
