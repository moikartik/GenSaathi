// Checks each match with Sarvam Prism, explains the result with Sarvam-105B and translates it with Mayura.
//
// Prism can take a match away but never add one. The explanation is used only when it keeps every
// medicine name, the total and no number of its own. Otherwise the page's plain text is used. The
// doctor's warnings and the closing line never go through the model: they are added word for word.
import data from "../../site/data.js";
import { plainSummary, rupees, totals } from "../../site/core.js";
import { brands, failure, keepFor, languageFrom, linesFrom, numbersIn, problem, reply, sarvam, sarvamKey, translate } from "../shared.mjs";

const SURE = 0.9;
const NOT_SURE = "The second check was not sure of this match. Ask your pharmacist.";
const RULES = "Rewrite the facts for an older person in short, simple English sentences. Use only these facts. "
  + "Keep every medicine name and number. Add no medical advice. Use under 120 words.";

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

// True when the model kept the facts: every name, the total, and no number that is not in them.
export function keepsTheFacts(text, facts, lines) {
  const known = new Set(numbersIn(facts)), said = numbersIn(text), t = totals(lines);
  return lines.every((x) => text.toLowerCase().includes(x.brand.toLowerCase()))
    && said.every((n) => known.has(n)) && (!t.counted || said.includes(Number(rupees(t.saving))));
}

async function explain(lines, key, until) {
  const doctor = lines.filter((x) => x.status === "doctor"), rest = lines.filter((x) => x.status !== "doctor");
  if (rest.length) {
    const facts = plainSummary(rest, "").join(" ").trim();
    try {
      const out = await sarvam("/v2/chat/completions", {
        model: "sarvam-105b", reasoning_effort: "low", max_tokens: 2048, temperature: 0.2,
        messages: [{ role: "system", content: RULES }, { role: "user", content: facts }],
      }, key, 28, until);
      const text = (out.choices[0].message.content ?? "").trim();
      if (text && keepsTheFacts(text, facts, rest)) {
        return { parts: [text, ...doctor.map((x) => `${x.brand}: ${x.note}`), data.closing], byModel: true };
      }
    } catch (e) {
      if ([402, 403].includes(e.status)) throw e;
      console.error("explain: the model failed:", e.name, e.status ?? "");
    }
  }
  return { parts: plainSummary(lines, data.closing), byModel: false };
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

    let { parts, byModel } = await explain(checked, key, until);
    if (language !== "en-IN") {
      const translated = await Promise.all(parts.map((p) => translate(p, language, key, 15, until)));
      // Each part must keep its own numbers, so an amount can't move to another medicine.
      const same = (a, b) => String([...new Set(numbersIn(a))].sort()) === String([...new Set(numbersIn(b))].sort());
      if (translated.some((t, i) => !t || !same(t, parts[i]))) return problem(502, "number_changed");
      parts = translated;
    }
    return reply(200, { parts, language, byModel, checked: matched.length, blocked, note: NOT_SURE }, keepFor(byModel ? 86400 : 60));
  } catch (e) {
    return failure("explain", e);
  }
};

export const config = {
  path: "/api/explain",
  method: "GET",
  rateLimit: { windowLimit: 4, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
