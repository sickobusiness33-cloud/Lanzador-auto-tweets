// Lets Node import src/index.js as wrangler bundles it: "cloudflare:workers" becomes a stub
// and the panel's .html is imported as text (empty here: the tests do not look at it).
export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") {
    return { url: "data:text/javascript,export%20class%20DurableObject%20%7B%7D", shortCircuit: true };
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.endsWith(".html")) return { format: "module", source: "export default '';", shortCircuit: true };
  return next(url, context);
}
