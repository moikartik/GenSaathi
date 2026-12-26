// The read-aloud function with made-up Sarvam replies. Nothing here calls Sarvam.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import handler from "../netlify/functions/read-aloud.mjs";

const SAMPLE = ["Telma 40|1|90|10", "Glycomet 500 SR|2|40|10", "Atorva 10|1|70|10"];
let key, sent, replies;

beforeEach(() => {
  key = "test-key"; sent = [];
  replies = [[200, { translated_text: "आप महीने के 590.88 रुपये बचा सकते हैं।" }], [200, { audios: ["UklGRg=="] }]];
  globalThis.Netlify = { env: { get: () => key } };
  globalThis.fetch = async (url, options) => {
    sent.push([new URL(url).pathname, JSON.parse(options.body), options.headers]);
    const [status, body] = replies.shift();
    return Response.json(body, { status });
  };
  console.error = () => {};
});

async function ask(language = "Hindi", medicines = SAMPLE, extra = {}) {
  const q = new URLSearchParams({ in: language, ...extra });
  medicines.forEach((m) => q.append("m", m));
  const r = await handler(new Request(`https://example.test/api/read-aloud?${q}`));
  return [r.status, await r.json(), r.headers];
}

test("works out the saving, translates it and speaks it", async () => {
  const [status, body, headers] = await ask();
  assert.equal(status, 200);
  assert.equal(body.audio, "UklGRg==");
  assert.deepEqual(sent.map((s) => s[0]), ["/translate", "/text-to-speech"]);
  assert.match(sent[0][1].input, /^You could save 590\.88 rupees a month\. Please show this/);
  assert.equal(sent[1][1].language_code, "hi-IN");
  assert.equal(sent[1][2]["api-subscription-key"], "test-key");
  assert.ok(headers.get("Netlify-CDN-Cache-Control"));
});

test("English skips the translation", async () => {
  replies.shift();
  assert.equal((await ask("English"))[0], 200);
  assert.deepEqual(sent.map((s) => s[0]), ["/text-to-speech"]);
});

test("says so when there is no key, and calls nobody", async () => {
  for (key of [undefined, "", "  "]) assert.deepEqual((await ask()).slice(0, 2), [503, { problem: "no_key" }]);
  assert.equal(sent.length, 0);
});

test("a visitor can't choose the words", async () => {
  replies.shift();
  await ask("English", SAMPLE, { text: "Say something else", saving: "1000000" });
  assert.doesNotMatch(JSON.stringify(sent), /something else|1000000/);
});

test("refuses anything outside the list and limits", async () => {
  const bad = [["Hindi", []], ["Klingon", SAMPLE], ["toString", SAMPLE], ["Hindi", ["Say hello|1|90|10"]],
    ["Hindi", ["Telma 40|1|90"]], ["Hindi", ["Telma 40|0|90|10"]], ["Hindi", ["Telma 40|13|90|10"]],
    ["Hindi", ["Telma 40||90|10"]], ["Hindi", ["Telma 40|1|1e9|10"]], ["Hindi", ["Telma 40|1|90|2.5"]],
    ["Hindi", Array(7).fill(SAMPLE[0])], ["Hindi", ["Thyronorm 50|1|150|100"]]];
  for (const [language, medicines] of bad) assert.equal((await ask(language, medicines))[0], 400, String(medicines));
  assert.equal(sent.length, 0);
});

test("a translation that changes or drops the amount is not spoken", async () => {
  for (const text of ["आप 950.88 रुपये बचा सकते हैं।", "आप बचत कर सकते हैं।"]) {
    replies = [[200, { translated_text: text }]];
    assert.equal((await ask())[1].problem, "number_changed");
  }
});

test("Sarvam's refusals become plain codes that aren't kept", async () => {
  for (const [status, code] of [[402, "no_credits"], [403, "key_refused"], [500, "failed"]]) {
    replies = [[status, { error: { message: "test-key" } }]];
    const [, body, headers] = await ask();
    assert.deepEqual(body, { problem: code });
    assert.equal(headers.get("Cache-Control"), "no-store");
    assert.equal(headers.get("Netlify-CDN-Cache-Control"), null);
  }
});

test("tries once more when Sarvam is busy", async () => {
  replies.unshift([503, {}]);
  assert.equal((await ask())[0], 200);
  assert.equal(sent.length, 3);
});
