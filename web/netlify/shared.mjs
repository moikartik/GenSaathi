// What the Sarvam functions share. The key stays here on the server, in the SARVAM_API_KEY variable.
import data from "../site/data.js";
import { workOut } from "../site/core.js";

const API = "https://api.sarvam.ai";
const MOST_MEDICINES = 6;
export const brands = new Map(data.brands.map((b) => [b.label, b]));

export const reply = (status, body, headers = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
// A busy service is usually free again within a minute, so the answer says when to try again.
export const problem = (status, code) => reply(status, { problem: code }, code === "busy" ? { "Retry-After": "30" } : {});
export const setting = (name) => (Netlify.env.get(name) ?? "").trim().replace(/^["']|["']$/g, "");
export const sarvamKey = () => setting("SARVAM_API_KEY");
export const photoKey = () => setting("GEMINI_API_KEY");
export const paidTier = () => setting("GEMINI_PAID_TIER").toLowerCase() === "yes";
const within = (v, low, high) => Number.isFinite(v) && v > low && v <= high;

export const languageFrom = (params) => {
  const name = params.get("in") ?? "";
  return Object.hasOwn(data.languages, name) ? data.languages[name] : null;
};

// The medicines, worked out from the same rules and limits as the page. Null when the request is not valid.
export function linesFrom(params) {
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
  return lines;
}

export const numbersIn = (text) => (text.replaceAll(",", "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

export class SarvamProblem extends Error {
  constructor(status) { super(`Sarvam answered ${status}`); this.status = status; }
}

// `until` is when the whole request must be over, because Netlify stops a function after 60 seconds.
export async function sarvam(path, body, key, seconds, until = Infinity) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(API + path, {
      method: "POST", body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1, Math.min(seconds * 1000, until - Date.now()))),
      headers: { "Content-Type": "application/json", "api-subscription-key": key },
    });
    if (r.ok) return r.json();
    if (![429, 502, 503].includes(r.status) || attempt) throw new SarvamProblem(r.status);
    await new Promise((done) => setTimeout(done, 1000));
  }
}

export async function translate(text, language, key, seconds, until) {
  const out = await sarvam("/translate", {
    input: text, source_language_code: "en-IN", target_language_code: language,
    model: "mayura:v1", mode: "classic-colloquial", numerals_format: "international",
  }, key, seconds, until);
  // Mayura sometimes misspells the scheme's name in English letters.
  return (out.translated_text ?? "").replace(/\bJan A[a-z]*dhi\b/g, "Jan Aushadhi");
}

export function failure(name, e) {
  console.error(`${name}:`, e.name, e.status ?? "");  // never the key or the message
  return problem(502, { 402: "no_credits", 403: "key_refused", 429: "busy" }[e.status] ?? "failed");
}

// The same answer is kept for a while, so it is not paid for twice.
export const keepFor = (seconds) => ({ "Netlify-CDN-Cache-Control": `public, durable, max-age=${seconds}`, "Netlify-Vary": "query" });
