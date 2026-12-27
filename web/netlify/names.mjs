// The exact name rules from gensaathi/matching.py and savings.py. tests/check_same_as_app.py compares them.
// Every word and number must fit exactly one brand. Anything else is a question for the visitor.
import reader from "./reader.js";

const filler = new Set(reader.filler);
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

function split(text) {
  const parts = (text ?? "").toLowerCase().match(/\d+(?:\.\d+)?|[a-z]+/g) ?? [];
  return [new Set(parts.filter((p) => p[0] >= "a" && !filler.has(p))), new Set(parts.filter((p) => p[0] <= "9").map(Number))];
}

export function resolve(name, strength) {
  const [words, numbers] = split(name);
  for (const n of split(strength)[1]) numbers.add(n);
  const units = new Set([...`${name ?? ""} ${strength ?? ""}`.toLowerCase().matchAll(/\d\s*(mcg|mg|g)\b/g)].map((m) => m[1]));
  if (!words.size || !numbers.size || units.size > 1) return null;
  const [unit = "none"] = units;
  const hits = reader.brands.filter((b) => same(new Set(b.words), words) && b.strengths[unit].some((s) => same(new Set(s), numbers)));
  return hits.length === 1 ? hits[0] : null;
}

export function dosesPerDay(text) {
  const t = (text ?? "").trim().toLowerCase();
  if (/^\d(\s*-\s*\d){2,3}$/.test(t)) return t.match(/\d/g).reduce((a, n) => a + Number(n), 0) || null;
  return Object.hasOwn(reader.times, t) ? reader.times[t] : null;
}

// The brand, only when the reading is clear and the form fits. The same check that app.py makes.
export function sureOf(m) {
  const found = resolve(m.name_as_written, m.strength);
  if (!found || (m.form && m.form.toLowerCase().replace(/s+$/, "") !== found.form)) return null;
  return m.legibility === "clear" && !m.other_possible_names?.length ? found.label : null;
}
