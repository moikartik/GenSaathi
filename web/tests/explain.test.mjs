// The explain function with made-up Sarvam replies. Nothing here calls Sarvam.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { beforeEach, test } from "node:test";
import data from "../site/data.js";
import handler, { config } from "../netlify/functions/sarvam.mjs";

const SAMPLE = ["Telma 40|1|90|10", "Atorva 10|1|70|10"];
const write = (facts) => ({ medicines: facts.medicines.map((m) => ({ name: m.name, sentence: `In simple words, ${m.fact}` })), total: facts.total ? `Good news. ${facts.total}` : "" });
let key, sent, sure, wording, translated, fail;

beforeEach(() => {
  key = "test-key"; sent = []; sure = () => 0.98; wording = write; translated = (text) => `हिंदी ${text}`; fail = {};
  globalThis.Netlify = { env: { get: () => key } };
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname, body = JSON.parse(options.body);
    sent.push([path, body]);
    if (fail[path]) return Response.json({}, { status: fail[path] });
    return Response.json({
      "/v2/systemone": () => ({ answers: { same: { type: "noul", noul: sure(body.state) } } }),
      "/v2/chat/completions": () => ({ choices: [{ message: { content: JSON.stringify(wording(JSON.parse(body.messages[1].content))) } }] }),
      "/translate": () => ({ translated_text: translated(body.input) }),
    }[path]());
  };
  console.error = console.warn = () => {};
});

async function ask(language = "English", medicines = SAMPLE, extra = {}) {
  const q = new URLSearchParams({ do: "explain", in: language, ...extra });
  medicines.forEach((m) => q.append("m", m));
  const r = await handler(new Request(`https://example.test/api/sarvam?${q}`));
  return [r.status, await r.json(), r.headers];
}
const calls = (path) => sent.filter((s) => s[0] === path).map((s) => s[1]);

test("checks every match, then explains, and adds the closing line itself", async () => {
  const [status, body, headers] = await ask();
  assert.equal(status, 200);
  assert.equal(body.parts.length, 4);
  assert.ok(body.parts[0].startsWith("In simple words, Telma 40") && body.parts[2].startsWith("Good news.") && body.parts[3] === data.closing);
  assert.deepEqual([body.written, body.asked, body.checked, body.blocked], [3, 3, 2, []]);
  assert.deepEqual(calls("/v2/systemone")[0].state.brand, { ingredients: ["telmisartan 40 mg"], form: "tablet", release: "immediate" });
  assert.match(headers.get("Netlify-CDN-Cache-Control"), /86400/);
});

test("a match Prism is not sure of loses its generic and its saving", async () => {
  for (const answer of [0.89, 0, undefined, NaN]) {
    sent = [];
    sure = (state) => (state.brand.ingredients[0].startsWith("telmi") ? answer : 0.98);
    const [, body] = await ask();
    assert.deepEqual([body.blocked, body.written], [["Telma 40"], 3]);
    const facts = calls("/v2/chat/completions")[0].messages[1].content;
    assert.match(facts, /Telma 40: The second check was not sure/);
    assert.doesNotMatch(facts, /Telmisartan|37\.14|415\.62/);
    assert.match(body.parts[2], /182\.76/);
  }
});

test("only a sentence that keeps its own facts is used", async () => {
  const change = (edit) => (facts) => { const a = write(facts); edit(a); return a; };
  const first = (text) => change((a) => { a.medicines[0].sentence = text; });
  for (wording of [first(""), first(null), first("Your first tablet costs 37.14 rupees instead of 270."), first("Telma 40 costs less."),
    first("Telma 40 costs 27.24 rupees instead of 210."), first("Telma 40 costs 37.14 rupees instead of 270. Take 3 a day."),
    change((a) => a.medicines.shift()), change((a) => { a.medicines[0].name = "Telma"; })]) {
    const [, body, headers] = await ask();
    assert.equal(body.parts[0], "Telma 40: the Jan Aushadhi match is Telmisartan Tablets IP 40mg. It costs 37.14 rupees a month instead of 270.");
    assert.equal(body.written, 2);
    assert.match(headers.get("Netlify-CDN-Cache-Control"), /max-age=60$/);
  }
  wording = change((a) => { a.total = "You could save 999 rupees."; });
  assert.equal((await ask())[1].parts[2], "You could save 415.62 rupees a month.");
  for (wording of [() => null, () => [], () => ({ medicines: "x" })]) assert.equal((await ask())[1].written, 0);
});

test("a model that is down still leaves the plain text, but a failed check shows nothing", async () => {
  fail["/v2/chat/completions"] = 500;
  assert.deepEqual([(await ask())[1].written, (await ask())[1].parts.length], [0, 4]);
  fail = { "/v2/systemone": 500 };
  assert.deepEqual((await ask()).slice(0, 2), [502, { problem: "failed" }]);
});

test("doctor-only medicines never reach a model and keep their warning word for word", async () => {
  const [, body] = await ask("English", [...SAMPLE, "Thyronorm 50|||"]);
  assert.equal(body.parts[2], `Thyronorm 50: ${data.brands.find((b) => b.label === "Thyronorm 50").doctor}`);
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

test("each visitor has a limit, and the site stays within the plan's two", async () => {
  assert.ok(config.rateLimit.windowLimit <= 8 && config.rateLimit.aggregateBy.includes("ip"));
  const folder = new URL("../netlify/functions/", import.meta.url);
  const all = await Promise.all(readdirSync(folder).map((f) => import(new URL(f, folder))));
  assert.ok(all.filter((f) => f.config.rateLimit).length <= 2);
  assert.equal((await handler(new Request("https://example.test/api/sarvam?do=toString"))).status, 400);
});
