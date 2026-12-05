// Verify src/content.js Go-estimate ratios against the public Go pricing page.
// Usage: bun run scripts/check-ratios.mjs
const PAGE = "https://opencode.ai/console/go";

const html = await (await fetch(PAGE, { headers: { "user-agent": "Mozilla/5.0" } })).text();

const page = new Map();
const rowRe = /<tr[^>]*data-model="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g;
for (const m of html.matchAll(rowRe)) {
  const model = m[1];
  const tds = m[2].match(/<td[^>]*>[\s\S]*?<\/td>/g) || [];
  const usage = tds.find((td) => td.includes('data-allowance-type="usage"'));
  if (!usage) continue;
  const goSpan = (usage.match(/<span[^>]*data-plan="go"[^>]*>[\s\S]*?<\/span>/) || [])[0]
    || (usage.match(/<span[^>]*data-plan="go"[^>]*>[\s\S]*/) || [])[0];
  if (!goSpan) continue;
  const text = goSpan.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const price = text.match(/\$\s*([\d,]+(?:\.\d+)?)/);
  if (price) page.set(model, Number(price[1].replace(/,/g, "")) / 60);
}

const source = await Bun.file(new URL("../src/content.js", import.meta.url)).text();
const block = source.match(/const MODEL_RATIOS = \{([\s\S]*?)\};/);
if (!block) throw new Error("MODEL_RATIOS not found");
const code = new Map();
for (const m of block[1].matchAll(/'([^']+)':\s*([\d.]+)\s*\/\s*([\d.]+)/g)) {
  code.set(m[1], Number(m[2]) / Number(m[3]));
}

const norm = (k) => k.replace(/\./g, "-");
const codeByNorm = new Map([...code].map(([k, v]) => [norm(k), v]));
const pageNorms = new Set([...page.keys()].map(norm));
const missing = [...page.keys()].filter((k) => !codeByNorm.has(norm(k)));
const mismatch = [...page.entries()].filter(([k, v]) => codeByNorm.has(norm(k)) && Math.abs(codeByNorm.get(norm(k)) - v) > 1e-9).map(([k, v]) => ({ model: k, page: v, code: codeByNorm.get(norm(k)) }));
const extra = [...code.keys()].filter((k) => !pageNorms.has(norm(k)));

console.log("Go pricing page models:", page.size);
console.log("MODEL_RATIOS entries:", code.size);
console.log("Missing from code:", missing.length ? missing.join(", ") : "none");
console.log("Mismatched:", mismatch.length ? JSON.stringify(mismatch) : "none");
console.log("Not on page (legacy):", extra.length ? extra.join(", ") : "none");
