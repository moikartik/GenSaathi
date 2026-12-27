// Checks each match with Sarvam Prism, explains the result with Sarvam-105B and translates it with Mayura.
//
// Prism can take a match away but never add one. Sarvam-105B writes one sentence for each medicine and
// one for the total, and each is checked against its own facts. A sentence that loses the name, loses an
// amount or brings in another number is replaced by the page's plain wording. The doctor's warnings and
// the closing line never go through the model: they are added word for word.
import data from "../site/data.js";
import { plainSummary, rupees, totals } from "../site/core.js";
import { brands, failure, keepFor, languageFrom, linesFrom, numbersIn, problem, reply, sarvam, sarvamKey, translate } from "./shared.mjs";

const SURE = 0.9;
const NOT_SURE = "The second check was not sure of this match. Ask your pharmacist.";
const RULES = "You explain medicine costs to an older person in India, the way a kind grandchild would. Give one entry for each fact, with the "
  + "same name. Rewrite the fact in your own "
  + "words, in one or two short, simple English sentences. Copy the medicine name, the Jan Aushadhi product name and every rupee amount "
  + "exactly as written. Use no other numbers. Add no medical advice and nothing that is not in the fact. Example: the fact "
  + "'Brandol 5: the Jan Aushadhi match is Genericol Tablets IP 5mg. It costs 12 rupees a month instead of 90. That saves 78 rupees a month.' "
  + "becomes 'You pay 90 rupees a month for Brandol 5. The Jan Aushadhi one, Genericol Tablets IP 5mg, costs 12 rupees. That leaves 78 rupees in your pocket.'";
const ANSWER = {
  type: "object", additionalProperties: false, required: ["sentences"],
  properties: { sentences: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["name", "sentence"],
    properties: { name: { type: "string" }, sentence: { type: "string" } },
  } } },
};

// Prism's probability that both are the same medicine.
async function sameMedicine(line, key, until) {
  const brand = brands.get(line.brand);
  const out = await sarvam("/v2/systemone", {
    model: "sarvam-prism",
    state: { brand: brand.is, generic: brand.generic.is },
    questions: { same: {
      type: "noul",
      instructions: "Do both entries have the same active ingredients, strength, form and release type?",
      criteria: { true: "All four are the same", false: "Any one of the four differs or is unclear" },
    } },
  }, key, 10, until);
  return out.answers.same.noul;
}

const amounts = (x) => (x.status === "saving" ? [x.now, x.later].map((n) => Number(rupees(n))) : []);

// Why a sentence can't be used, or "" when it has every name and amount and no number that is not in its fact.
export function lost(sentence, fact, names, needed) {
  const known = new Set(numbersIn(fact)), said = numbersIn(sentence), low = sentence.toLowerCase();
  if (!names.every((n) => low.includes(n.toLowerCase()))) return "name";
  if (!needed.every((n) => said.includes(n))) return "amount";
  return said.every((n) => known.has(n)) ? "" : "new number";
}

// The model's sentences by name, or none when it is down or gives nothing usable.
async function askTheModel(facts, thinking, key, until) {
  try {
    const out = await sarvam("/v2/chat/completions", {
      model: "sarvam-105b", reasoning_effort: thinking, max_tokens: 4096, temperature: 0.2,
      response_format: { type: "json_schema", json_schema: { name: "explanation", strict: true, schema: ANSWER } },
      messages: [{ role: "system", content: RULES }, { role: "user", content: JSON.stringify({ facts }) }],
    }, key, 20, until);
    const said = JSON.parse(out.choices[0].message.content || "{}").sentences;
    if (!Array.isArray(said)) console.warn("explain: the model gave no sentences:", out.choices[0].finish_reason);
    return new Map((Array.isArray(said) ? said : []).map((x) => [x?.name, typeof x?.sentence === "string" ? x.sentence.trim() : ""]));
  } catch (e) {
    if ([402, 403].includes(e.status)) throw e;
    console.error("explain: the model failed:", e.name, e.status ?? "");
    return new Map();
  }
}

async function explain(lines, key, until) {
  const t = totals(lines);
  const items = lines.map((x) => {
    const own = plainSummary([x], "")[0], saves = x.status === "saving";
    return { name: x.brand, own, model: x.status !== "doctor", fact: saves ? `${own} That saves ${rupees(x.saving)} rupees a month.` : own,
      names: saves ? [x.brand, "Jan Aushadhi", x.generic.label] : [x.brand], needed: saves ? [x.now, x.later].map((n) => Number(rupees(n))) : [] };
  });
  if (t.counted) {
    const own = `You could save ${rupees(t.saving)} rupees a month.`;
    items.push({ name: "Total", own, model: true, fact: own, names: [], needed: [Number(rupees(t.saving))] });
  }
  // Rewriting needs no long thinking, so the first round has none. The second asks again for what is still missing.
  for (const thinking of [null, "low"]) {
    const open = items.filter((x) => x.model && !x.text);
    if (!open.length) break;
    const said = await askTheModel(open.map(({ name, fact }) => ({ name, fact })), thinking, key, until);
    for (const x of open) {
      const text = said.get(x.name), why = text ? lost(text, x.fact, x.names, x.needed) : "empty";
      if (why) console.warn("explain: a sentence was not used:", why);
      else x.text = text;
    }
  }
  const asked = items.filter((x) => x.model);
  return { parts: [...items.map((x) => x.text ?? x.own), data.closing], written: asked.filter((x) => x.text).length, asked: asked.length };
}

export default async (request) => {
  const params = new URL(request.url).searchParams;
  const language = languageFrom(params), lines = linesFrom(params);
  if (!language || !lines) return problem(400, "not_valid");
  const key = sarvamKey();
  if (!key) return problem(503, "no_key");

  const until = Date.now() + 55_000;
  try {
    const matched = lines.filter((x) => x.status === "saving");
    const sure = await Promise.all(matched.map((x) => sameMedicine(x, key, until)));
    const blocked = matched.filter((_, i) => !(sure[i] >= SURE)).map((x) => x.brand);  // no answer counts as not sure
    const checked = lines.map((x) => (blocked.includes(x.brand) ? { brand: x.brand, status: "no_match", note: NOT_SURE } : x));

    let { parts, written, asked } = await explain(checked, key, until - 16_000);  // leaves time to translate
    if (language !== "en-IN") {
      const translated = await Promise.all(parts.map((p) => translate(p, language, key, 15, until, "classic-colloquial")));
      // Each part must keep its own numbers, so an amount can't move to another medicine.
      const same = (a, b) => String([...new Set(numbersIn(a))].sort()) === String([...new Set(numbersIn(b))].sort());
      if (translated.some((t, i) => !t || !same(t, parts[i]))) return problem(502, "number_changed");
      parts = translated;
    }
    return reply(200, { parts, language, written, asked, checked: matched.length, blocked, note: NOT_SURE }, keepFor(written === asked ? 86400 : 60));
  } catch (e) {
    return failure("explain", e);
  }
};
