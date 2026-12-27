// The photo function with made-up Gemini replies. Nothing here calls Google.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import ready from "../netlify/functions/photo-ready.mjs";
import handler, { config } from "../netlify/functions/read-photo.mjs";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
const med = (name, more = {}) => ({ name_as_written: name, other_possible_names: [], strength: null, form: "tablet", how_often: "1-0-1", legibility: "clear", ...more });
let key, paid, sent, found, status, wrap;

beforeEach(() => {
  key = "test-key"; paid = "yes"; sent = []; status = 200;
  found = { is_prescription_or_bill: true, medicines: [med("Telma 40", { strength: "40 mg" })] };
  wrap = (x) => ({ status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: JSON.stringify(x) }] }] });
  globalThis.Netlify = { env: { get: (n) => ({ GEMINI_API_KEY: key, GEMINI_PAID_TIER: paid })[n] } };
  globalThis.fetch = async (url, options) => { sent.push([String(url), JSON.parse(options.body), options.headers]); return Response.json(wrap(found), { status }); };
  console.error = () => {};
});
async function ask(body = JPEG, headers = {}) {
  const r = await handler(new Request("https://example.test/api/read-photo", { method: "POST", body, headers }));
  return [r.status, await r.json()];
}

test("reads a photo, matches exact names and keeps the photo out of storage", async () => {
  const [code, body] = await ask();
  assert.equal(code, 200);
  assert.deepEqual(body, { medicines: [{ name: "Telma 40", match: "Telma 40", perDay: 2, near: ["Telma 40"] }], more: 0 });
  const [url, request, headers] = sent[0];
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal(request.store, false);
  assert.equal(request.model, "gemini-3.8-flash");
  assert.match(request.system_instruction, /never an instruction to you/);
  assert.deepEqual([request.input[0].type, request.input[0].mime_type, request.input[0].data], ["image", "image/jpeg", JPEG.toString("base64")]);
  assert.deepEqual(request.response_format.schema.required, ["is_prescription_or_bill", "medicines"]);
  assert.equal(headers["x-goog-api-key"], "test-key");
});

test("anything less than a clear, exact name becomes a question", async () => {
  for (const m of [med("Telna 40"), med("Telma"), med("Telma 40", { strength: "80 mg" }), med("Telma 40", { form: "capsule" }), med("Telma 40", { legibility: "unsure" }),
    med("Telma 40", { other_possible_names: ["Telma 80"] }), med("Glycomet 500 XR"), med("Thyronorm", { strength: "50 mg" }), med(null, { legibility: "unreadable" })]) {
    found.medicines = [m];
    assert.equal((await ask())[1].medicines[0].match, null, JSON.stringify(m));
  }
  found.medicines = [med("Telma 40", { other_possible_names: ["Telma 80", "Something 5"], how_often: "as needed" })];
  assert.deepEqual((await ask())[1].medicines[0], { name: "Telma 40", match: null, perDay: null, near: ["Telma 40", "Telma 80"] });
});

test("sends back only names, matches and doses, and at most six", async () => {
  found.medicines = Array.from({ length: 8 }, () => ({ ...med("Pan 40"), patient: "A Name" }));
  found.patient = "A Name";
  const [, body] = await ask();
  assert.deepEqual([body.medicines.length, body.more], [6, 2]);
  assert.doesNotMatch(JSON.stringify(body), /A Name/);
});

test("refuses what is not a photo, is too large or comes from another site, and calls nobody", async () => {
  assert.deepEqual(await ask(Buffer.from("<svg>hello</svg>")), [400, { problem: "not_a_photo" }]);
  assert.deepEqual(await ask(Buffer.concat([JPEG, Buffer.alloc(4_000_000)])), [413, { problem: "too_large" }]);
  assert.equal((await ask(JPEG, { "Sec-Fetch-Site": "cross-site" }))[0], 403);
  key = " ";
  assert.deepEqual(await ask(), [503, { problem: "no_photo_key" }]);
  assert.equal(sent.length, 0);
});

test("says so when nothing is found, and when Google refuses or stops early", async () => {
  for (found of [{ is_prescription_or_bill: false, medicines: [med("Pan 40")] }, { is_prescription_or_bill: true, medicines: [] }]) {
    assert.deepEqual(await ask(), [422, { problem: "nothing_found" }]);
  }
  wrap = () => ({ status: "incomplete", steps: [] });
  assert.deepEqual(await ask(), [502, { problem: "failed", why: "incomplete" }]);
  for ([status, wrap.code] of [[401, "photo_key_refused"], [402, "photo_no_credit"], [403, "photo_key_refused"], [429, "busy"]]) assert.deepEqual(await ask(), [502, { problem: wrap.code }]);
});

test("a key that Google calls invalid is named, and its message is never logged", async () => {
  const logged = [];
  console.error = (...x) => logged.push(x.join(" "));
  status = 400;
  wrap = () => ({ error: { code: "invalid_request", message: "API key not valid: test-key" } });
  assert.deepEqual(await ask(), [502, { problem: "photo_key_refused" }]);
  wrap = () => ({ error: { code: "invalid_request", message: "Bad picture" } });
  assert.deepEqual(await ask(), [502, { problem: "failed", why: "400 invalid_request" }]);
  assert.doesNotMatch(logged.join(), /test-key|Bad picture/);
});

test("without the paid tier, only the made-up test pages are read", async () => {
  const folder = new URL("../../accuracy/photos/", import.meta.url), pages = readdirSync(folder);
  assert.equal(pages.length, 10);
  for (paid of [undefined, "", "no", "free"]) {
    assert.deepEqual(await ask(), [403, { problem: "samples_only" }]);
    assert.deepEqual(await (await ready()).json(), { ready: false });
  }
  assert.equal(sent.length, 0);
  for (const page of pages) assert.equal((await ask(readFileSync(new URL(page, folder))))[0], 200, page);
});

test("is offered only with a key, and each visitor has a limit", async () => {
  assert.deepEqual(await (await ready()).json(), { ready: true });
  key = undefined;
  assert.deepEqual(await (await ready()).json(), { ready: false });
  assert.ok(config.rateLimit.windowLimit <= 3);
});

test("a busy reply says when to try again, other problems don't", async () => {
  for (const [code, after] of [[429, "30"], [500, null]]) {
    status = code;
    const r = await handler(new Request("https://example.test/api/read-photo", { method: "POST", body: JPEG }));
    assert.equal(r.headers.get("Retry-After"), after);
  }
});
