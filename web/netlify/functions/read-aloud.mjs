// Reads the monthly saving aloud: Sarvam Mayura translates it, then a Sarvam text-to-speech model speaks it.
//
// SARVAM_TTS_MODEL and SARVAM_TTS_SPEAKER choose the model and voice. Without them, or when Sarvam
// can't use them, Bulbul v3 speaks, and the reply says which one did.
//
// The key stays here on the server, in the SARVAM_API_KEY environment variable. A visitor can only
// send medicine names from the list, numbers and a language. The sentence is always built here, so
// nobody can make it say something else.
import data from "../../site/data.js";
import { rupees, totals, workOut } from "../../site/core.js";

const API = "https://api.sarvam.ai";
const MOST_MEDICINES = 6;
const BACKUP = { model: "bulbul:v3", speaker: "shubh" };
const brands = new Map(data.brands.map((b) => [b.label, b]));

const reply = (status, body, headers = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const problem = (status, code) => reply(status, { problem: code });
const within = (v, low, high) => Number.isFinite(v) && v > low && v <= high;

// The saving, worked out from the same rules and limits as the page. Null when the request is not valid.
export function savingFrom(params) {
  const rows = params.getAll("m");
  if (!rows.length || rows.length > MOST_MEDICINES) return null;
  const lines = [];
  for (const row of rows) {
    const [label, ...rest] = row.split("|");
    const [perDay, paid, size] = rest.map((x) => (x.trim() ? Number(x) : NaN));
    if (rest.length !== 3 || !brands.has(label)) return null;
    // Only a medicine with a generic needs its numbers. The page leaves them empty for the others.
    if (brands.get(label).generic && !(within(perDay, 0, 12) && within(paid, 0, 100000)
      && within(size, 0, 1000) && Number.isInteger(size))) return null;
    lines.push(workOut(brands.get(label), perDay, paid, size, data.days));
  }
  const t = totals(lines);
  return t.counted ? rupees(t.saving) : null;
}

export function sentence(saving) {
  return `You could save ${saving} rupees a month. ${data.closing}`;
}

export const numbersIn = (text) => (text.replaceAll(",", "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

class SarvamProblem extends Error {
  constructor(status) { super(`Sarvam answered ${status}`); this.status = status; }
}

async function sarvam(path, body, key, seconds) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(API + path, {
      method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(seconds * 1000),
      headers: { "Content-Type": "application/json", "api-subscription-key": key },
    });
    if (r.ok) return r.json();
    if (![429, 502, 503].includes(r.status) || attempt) throw new SarvamProblem(r.status);
    await new Promise((done) => setTimeout(done, 1000));
  }
}

// Netlify stops a function after 60 seconds, so the three waits together stay under that.
async function speak(text, language, key) {
  const say = async (voice, seconds) => (await sarvam("/text-to-speech", {
    text, language_code: language, ...voice, pace: 0.9, output_audio_codec: "wav",
  }, key, seconds)).audios[0];
  const setting = (name) => (Netlify.env.get(name) ?? "").trim();
  const chosen = { model: setting("SARVAM_TTS_MODEL"), speaker: setting("SARVAM_TTS_SPEAKER") };
  if (chosen.model && chosen.speaker) {
    try {
      return { audio: await say(chosen, 38), voice: "latest" };
    } catch (e) {
      if ([402, 403].includes(e.status)) throw e;  // the backup would be refused too
      console.error("read-aloud: chosen voice failed:", e.name, e.status ?? "");
    }
  }
  return { audio: await say(BACKUP, 10), voice: "bulbul-v3", backup: Boolean(chosen.model) };
}

export default async (request) => {
  const params = new URL(request.url).searchParams;
  const name = params.get("in") ?? "";
  const language = Object.hasOwn(data.languages, name) ? data.languages[name] : null;
  const saving = savingFrom(params);
  if (!language || saving === null) return problem(400, "not_valid");

  const key = (Netlify.env.get("SARVAM_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
  if (!key) return problem(503, "no_key");

  try {
    let text = sentence(saving);
    if (language !== "en-IN") {
      const out = await sarvam("/translate", {
        input: text, source_language_code: "en-IN", target_language_code: language,
        model: "mayura:v1", mode: "modern-colloquial", numerals_format: "international",
      }, key, 8);
      text = out.translated_text;
      const said = numbersIn(text);
      if (!said.length || said.some((n) => n !== Number(saving))) return problem(502, "number_changed");
    }
    const { audio, voice, backup } = await speak(text, language, key);
    // The same saving in the same language is kept for a day, so it is not paid for twice.
    // Speech from the backup is kept for a minute only, so the chosen voice gets another try.
    return reply(200, { text, language, voice, audio }, {
      "Netlify-CDN-Cache-Control": `public, durable, max-age=${backup ? 60 : 86400}`, "Netlify-Vary": "query",
    });
  } catch (e) {
    console.error("read-aloud:", e.name, e.status ?? "");  // never the key or the message
    return problem(502, { 402: "no_credits", 403: "key_refused", 429: "busy" }[e.status] ?? "failed");
  }
};

export const config = {
  path: "/api/read-aloud",
  method: "GET",
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
