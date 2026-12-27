// Reads the medicines from a photo of a printed prescription or bill with an OpenAI model.
//
// The model only copies what is written. The exact name rules decide whether a name is known, and the
// page asks the visitor about every other one. The photo is not stored here, and `store: false` asks
// OpenAI not to keep the request in the account's history. The key stays here on the server.
import reader from "../reader.js";
import { dosesPerDay, resolve, sureOf } from "../names.mjs";
import { problem, reply } from "../shared.mjs";

const LARGEST = 4_000_000;  // bytes. The page shrinks a photo to well under this.
const MOST_MEDICINES = 6;
const text = { type: ["string", "null"] };
const SCHEMA = {
  type: "object", additionalProperties: false, required: ["is_prescription_or_bill", "medicines"],
  properties: {
    is_prescription_or_bill: { type: "boolean" },
    medicines: { type: "array", items: {
      type: "object", additionalProperties: false,
      required: ["name_as_written", "other_possible_names", "strength", "form", "how_often", "legibility"],
      properties: { name_as_written: text, other_possible_names: { type: "array", items: { type: "string" } }, strength: text,
        form: text, how_often: text, legibility: { type: "string", enum: ["clear", "unsure", "unreadable"] } },
    } },
  },
};

// What the file really is, whatever it says it is.
export function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
}

async function read(image, type, key) {
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", signal: AbortSignal.timeout(50_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: (Netlify.env.get("OPENAI_READER_MODEL") ?? "").trim() || reader.model,
      instructions: reader.instructions, store: false, max_output_tokens: 6000,
      input: [{ role: "user", content: [
        { type: "input_text", text: reader.ask },
        { type: "input_image", image_url: `data:${type};base64,${image.toString("base64")}`, detail: "high" },
      ] }],
      text: { format: { type: "json_schema", name: "prescription", strict: true, schema: SCHEMA } },
    }),
  });
  if (!r.ok) throw Object.assign(new Error("OpenAI refused"), { status: r.status });
  const out = await r.json();
  const said = (out.output ?? []).flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text;
  if (out.status !== "completed" || !said) throw new Error("no reading");
  return JSON.parse(said);
}

export default async (request) => {
  // Other sites can't use this page's key from their own pages.
  if (request.headers.get("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site") !== "same-origin") return problem(403, "not_valid");
  const key = (Netlify.env.get("OPENAI_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
  if (!key) return problem(503, "no_photo_key");
  if (Number(request.headers.get("Content-Length")) > LARGEST) return problem(413, "too_large");
  const image = Buffer.from(await request.arrayBuffer());
  if (image.length > LARGEST) return problem(413, "too_large");
  const type = imageType(image);
  if (!type) return problem(400, "not_a_photo");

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
    console.error("read-photo:", e.name, e.status ?? "");  // never the key, the photo or the reading
    return problem(502, { 401: "photo_key_refused", 403: "photo_key_refused", 429: "busy" }[e.status] ?? "failed");
  }
};

export const config = {
  path: "/api/read-photo",
  method: "POST",
  rateLimit: { windowLimit: 3, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
