// The explain function with made-up Sarvam replies. Nothing here calls Sarvam.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import data from "../site/data.js";
import handler, { config } from "../netlify/functions/explain.mjs";

const SAMPLE = ["Telma 40|1|90|10", "Atorva 10|1|70|10"];
const GOOD = "Telma 40 costs you 270 rupees a month. The generic costs 37.14. Atorva 10 costs 210. The generic costs 27.24. You could save 415.62 rupees a month.";
let key, sent, sure, wording, translated, fail;

beforeEach(() => {
  key = "test-key"; sent = []; sure = () => 0.98; wording = GOOD; translated = (text) => `हिंदी ${text}`; fail = {};
  globalThis.Netlify = { env: { get: () => key } };
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname, body = JSON.parse(options.body);
    sent.push([path, body]);
    if (fail[path]) return Response.json({}, { status: fail[path] });
    return Response.json({
      "/v2/systemone": () => ({ answers: { same: { type: "noul", noul: sure(body.state) } } }),
      "/v2/chat/completions": () => ({ choices: [{ message: { content: wording } }] }),
      "/translate": () => ({ translated_text: translated(body.input) }),
    }[path]());
  };
  console.error = () => {};
});

async function ask(language = "English", medicines = SAMPLE, extra = {}) {
  const q = new URLSearchParams({ in: language, ...extra });
  medicines.forEach((m) => q.append("m", m));
  const r = await handler(new Request(`https://example.test/api/explain?${q}`));
  return [r.status, await r.json(), r.headers];
}
const calls = (path) => sent.filter((s) => s[0] === path).map((s) => s[1]);

test("checks every match, then explains, and adds the closing line itself", async () => {
  const [status, body, headers] = await ask();
  assert.equal(status, 200);
  assert.deepEqual(body.parts, [GOOD, data.closing]);
  assert.deepEqual([body.byModel, body.checked, body.blocked], [true, 2, []]);
  assert.deepEqual(calls("/v2/systemone")[0].state.brand, { ingredients: ["telmisartan 40 mg"], form: "tablet", release: "immediate" });
  assert.match(headers.get("Netlify-CDN-Cache-Control"), /86400/);
});

test("a match Prism is not sure of loses its generic and its saving", async () => {
  for (const answer of [0.89, 0, undefined, NaN]) {
    sent = [];
    sure = (state) => (state.brand.ingredients[0].startsWith("telmi") ? answer : 0.98);
    wording = "Telma 40 has no sure match. Atorva 10 costs 210, or 27.24 as a generic. You could save 182.76 rupees.";
    const [, body] = await ask();
    assert.deepEqual([body.blocked, body.byModel], [["Telma 40"], true]);
    const facts = calls("/v2/chat/completions")[0].messages[1].content;
    assert.match(facts, /Telma 40: The second check was not sure/);
    assert.doesNotMatch(facts, /Telmisartan|37\.14|415\.62/);
  }
});

test("wording that drops a name, the total or a fact is replaced by plain text", async () => {
  for (wording of ["", null, GOOD.replace("Atorva 10", "The other one"), GOOD.replace("415.62", "999"), GOOD.replace("You could save 415.62 rupees a month.", ""), `${GOOD} Take 3 a day.`]) {
    const [status, body, headers] = await ask();
    assert.equal(status, 200);
    assert.equal(body.byModel, false);
    assert.match(body.parts.join(" "), /You could save 415\.62 rupees a month\. Please show this/);
    assert.match(headers.get("Netlify-CDN-Cache-Control"), /max-age=60$/);
  }
});

test("a model that is down still leaves the plain text, but a failed check shows nothing", async () => {
  fail["/v2/chat/completions"] = 500;
  assert.equal((await ask())[1].byModel, false);
  fail = { "/v2/systemone": 500 };
  assert.deepEqual((await ask()).slice(0, 2), [502, { problem: "failed" }]);
});

test("doctor-only medicines never reach a model and keep their warning word for word", async () => {
  const [, body] = await ask("English", [...SAMPLE, "Thyronorm 50|||"]);
  assert.equal(body.parts[1], `Thyronorm 50: ${data.brands.find((b) => b.label === "Thyronorm 50").doctor}`);
  assert.doesNotMatch(JSON.stringify([calls("/v2/systemone"), calls("/v2/chat/completions")]), /thyro/i);
  sent = [];
  assert.equal((await ask("English", ["Thyronorm 50|||"]))[1].parts.length, 2);
  assert.equal(sent.length, 0);
});

test("translates each part, and refuses one that changes, drops or moves a number", async () => {
  const [, body] = await ask("Hindi");
  assert.ok(body.parts.every((p) => p.startsWith("हिंदी ")));
  assert.equal(calls("/translate")[0].target_language_code, "hi-IN");
  for (translated of [(t) => t.replace("415.62", "451.62"), (t) => t.replace("37.14", ""), () => ""]) {
    assert.deepEqual((await ask("Hindi")).slice(0, 2), [502, { problem: "number_changed" }]);
  }
});

test("refuses anything outside the list, and calls nobody without a key", async () => {
  for (const [l, m] of [["English", []], ["Klingon", SAMPLE], ["English", ["Say hello|1|90|10"]], ["English", ["Telma 40|||"]], ["English", Array(7).fill(SAMPLE[0])]]) {
    assert.equal((await ask(l, m))[0], 400);
  }
  key = "";
  assert.deepEqual((await ask()).slice(0, 2), [503, { problem: "no_key" }]);
  assert.equal(sent.length, 0);
});

test("a visitor can't add words, and Sarvam's refusals are named", async () => {
  await ask("English", SAMPLE, { text: "Say something else" });
  assert.doesNotMatch(JSON.stringify(sent), /something else/);
  for (const [status, code] of [[402, "no_credits"], [403, "key_refused"]]) {
    fail = { "/v2/systemone": status };
    assert.equal((await ask())[1].problem, code);
    fail = { "/v2/chat/completions": status };
    assert.equal((await ask())[1].problem, code);
  }
});

test("each visitor has a limit", () => assert.ok(config.rateLimit.windowLimit <= 6 && config.rateLimit.aggregateBy.includes("ip")));
