// Reads the medicines from a photo of a printed prescription or bill with Google Gemini.
//
// The model only copies what is written. The exact name rules decide whether a name is known, and the
// page asks the visitor about every other one. The photo is not stored here, and `store: false` keeps
// it out of the Gemini project's history. The key stays here on the server.
//
// On Gemini's free tier Google may use what is sent to improve its products, and people may review it.
// So visitors' photos are read only when GEMINI_PAID_TIER is "yes", which says that the key's project has
// billing on. Until then only the made-up test pages in accuracy/photos are read.
import { createHash } from "node:crypto";
import reader from "../reader.js";
import { dosesPerDay, resolve, sureOf } from "../names.mjs";
import { paidTier, photoKey, problem, reply, setting } from "../shared.mjs";

const LARGEST = 4_000_000;  // bytes. The page shrinks a photo to well under this.
const MOST_MEDICINES = 6;

// What the file really is, whatever it says it is.
export function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
}

// The kind of refusal, from the status and Google's own error code. Never the message, which can quote the request.
async function refusal(r) {
  const e = (await r.json().catch(() => ({}))).error ?? {};
  const code = String(e.code ?? ""), badKey = /API[ _]key/i.test(JSON.stringify(e)) && r.status === 400;
  return Object.assign(new Error("Gemini refused"), { status: badKey ? 401 : r.status, code: /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : "" });
}

async function read(image, type, key) {
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST", signal: AbortSignal.timeout(50_000),
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      model: setting("GEMINI_READER_MODEL") || reader.model,
      system_instruction: reader.instructions, store: false,
      input: [
        { type: "image", data: image.toString("base64"), mime_type: type, resolution: "high" },
        { type: "text", text: reader.ask },
      ],
      response_format: { type: "text", mime_type: "application/json", schema: reader.schema },
      generation_config: { thinking_level: "low", max_output_tokens: 6000 },
    }),
  });
  if (!r.ok) throw await refusal(r);
  const out = await r.json();
  const said = (out.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? [])
    .filter((c) => c.type === "text").map((c) => c.text).join("");
  if (out.status !== "completed" || !said) throw Object.assign(new Error("no reading"), { code: out.status });
  return JSON.parse(said);
}

export default async (request) => {
  // Other sites can't use this page's key from their own pages.
  if (request.headers.get("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site") !== "same-origin") return problem(403, "not_valid");
  const key = photoKey();
  if (!key) {
    // The names alone, never a value, so that a misspelt or empty setting shows in the server's log.
    const names = Object.keys(Netlify.env.toObject?.() ?? {}).filter((n) => /gemini|google/i.test(n));
    console.error(`No GEMINI_API_KEY. Settings with a similar name: ${names.join(", ") || "none"}.`);
    return problem(503, "no_photo_key");
  }
  if (Number(request.headers.get("Content-Length")) > LARGEST) return problem(413, "too_large");
  const image = Buffer.from(await request.arrayBuffer());
  if (image.length > LARGEST) return problem(413, "too_large");
  const type = imageType(image);
  if (!type) return problem(400, "not_a_photo");
  if (!paidTier() && !reader.samples.includes(createHash("sha256").update(image).digest("hex"))) return problem(403, "samples_only");

  try {
    const found = await read(image, type, key);
    if (!found.is_prescription_or_bill || !found.medicines.length) return problem(422, "nothing_found");
    const medicines = found.medicines.slice(0, MOST_MEDICINES).map((m) => ({
      name: (m.name_as_written ?? "").slice(0, 80), match: sureOf(m), perDay: dosesPerDay(m.how_often),
      // Only offered in the question, never picked.
      near: [...new Set([m.name_as_written, ...(m.other_possible_names ?? [])].map((n) => resolve(n, m.strength)?.label).filter(Boolean))].slice(0, 3),
    }));
    return reply(200, { medicines, more: Math.max(0, found.medicines.length - MOST_MEDICINES) });
  } catch (e) {
    console.error("read-photo:", e.name, e.status ?? "", e.code ?? "");  // never the key, the photo or the reading
    const code = { 401: "photo_key_refused", 402: "photo_no_credit", 403: "photo_key_refused", 429: "busy" }[e.status] ?? "failed";
    // The status and Google's short code say what went wrong. Nothing from the photo or the key is in them.
    return code === "failed" ? reply(502, { problem: code, why: [e.status, e.code || e.name].filter(Boolean).join(" ") }) : problem(502, code);
  }
};

export const config = {
  path: "/api/read-photo",
  method: "POST",
  rateLimit: { windowLimit: 3, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
