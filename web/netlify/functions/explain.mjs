// Checks each match with Sarvam Prism, explains the result with Sarvam-105B and translates it with Mayura.
//
// Prism can take a match away but never add one. Sarvam-105B writes one sentence for each medicine and
// one for the total, and each is checked against its own facts. A sentence that loses the name, loses an
// amount or brings in another number is replaced by the page's plain wording. The doctor's warnings and
// the closing line never go through the model: they are added word for word.
import data from "../../site/data.js";
import { plainSummary, rupees, totals } from "../../site/core.js";
import { brands, failure, keepFor, languageFrom, linesFrom, numbersIn, problem, reply, sarvam, sarvamKey, translate } from "../shared.mjs";

const SURE = 0.9;
const NOT_SURE = "The second check was not sure of this match. Ask your pharmacist.";
const RULES = "You explain medicine costs to an older person in India, the way a kind grandchild would. Rewrite each fact in your own "
  + "words, in one or two short, simple English sentences. Copy the medicine name, the Jan Aushadhi product name and every rupee amount "
  + "exactly as written. Use no other numbers. Add no medical advice and nothing that is not in the fact. Example: the fact "
  + "'Brandol 5: the Jan Aushadhi match is Genericol Tablets IP 5mg. It costs 12 rupees a month instead of 90. That saves 78 rupees a month.' "
  + "becomes 'You pay 90 rupees a month for Brandol 5. The Jan Aushadhi one, Genericol Tablets IP 5mg, costs 12 rupees. That leaves 78 rupees in your pocket.'";
const ANSWER = {
  type: "object", additionalProperties: false, required: ["medicines", "total"],
  properties: {
    medicines: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["name", "sentence"],
      properties: { name: { type: "string" }, sentence: { type: "string" } },
    } },
    total: { type: "string" },
  },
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

// Why a sentence can't be used, or "" when it names the medicine, says each amount and has no number
// that is not in its fact.
export function lost(sentence, fact, name, needed) {
  const known = new Set(numbersIn(fact)), said = numbersIn(sentence);
  if (!sentence.toLowerCase().includes(name.toLowerCase())) return "name";
  if (!needed.every((n) => said.includes(n))) return "amount";
  return said.every((n) => known.has(n)) ? "" : "new number";
}

async function askTheModel(facts, key, until) {
  try {
    const out = await sarvam("/v2/chat/completions", {
      model: "sarvam-105b", reasoning_effort: "low", max_tokens: 4096, temperature: 0.2,
      response_format: { type: "json_schema", json_schema: { name: "explanation", strict: true, schema: ANSWER } },
      messages: [{ role: "system", content: RULES }, { role: "user", content: JSON.stringify(facts) }],
    }, key, 28, until);
    return JSON.parse(out.choices[0].message.content);
  } catch (e) {
    if ([402, 403].includes(e.status)) throw e;
    console.error("explain: the model failed:", e.name, e.status ?? "");
    return null;
  }
}

async function explain(lines, key, until) {
  const rest = lines.filter((x) => x.status !== "doctor"), t = totals(lines);
  const plain = new Map(lines.map((x) => [x, plainSummary([x], "")[0]]));
  const facts = rest.map((x) => ({ name: x.brand, fact: plain.get(x) + (x.status === "saving" ? ` That saves ${rupees(x.saving)} rupees a month.` : "") }));
  const total = `You could save ${rupees(t.saving)} rupees a month.`;
  const answer = rest.length ? await askTheModel({ medicines: facts, ...(t.counted && { total }) }, key, until) : null;

  const said = Array.isArray(answer?.medicines) ? answer.medicines : [];
  let written = 0;
  const pick = (sentence, fact, name, needed, own) => {
    const text = typeof sentence === "string" ? sentence.trim() : "";
    const why = text ? lost(text, fact, name, needed) : "empty";
    if (why) {
      console.warn("explain: a sentence was not used:", why);
      return own;
    }
    written++;
    return text;
  };
  const parts = lines.map((x) => {
    if (x.status === "doctor") return plain.get(x);
    return pick(said.find((m) => m?.name === x.brand)?.sentence, facts.find((f) => f.name === x.brand).fact, x.brand, amounts(x), plain.get(x));
  });
  if (t.counted) parts.push(pick(answer?.total, total, "", [Number(rupees(t.saving))], total));
  return { parts: [...parts, data.closing], written, asked: rest.length + (t.counted ? 1 : 0) };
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

    let { parts, written, asked } = await explain(checked, key, until);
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

export const config = {
  path: "/api/explain",
  method: "GET",
  rateLimit: { windowLimit: 4, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
