import data from "./data.js";
import { plainSummary, rupees, totals, workOut } from "./core.js";

const NOT_LISTED = "Not in this list";
const MOST_MEDICINES = 6;  // the same limit as the server
const byLabel = new Map(data.brands.map((b) => [b.label, b]));
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// What the visitor has set. It lives in this page's memory only, so closing the page clears it.
const samples = data.samples.map((s) => ({
  own: false, medicines: s.medicines,
  settings: s.medicines.map((m) => ({ pick: m.match, perDay: m.per_day ?? "", paid: m.paid ?? "", size: m.pack_size ?? "" })),
}));
const mine = { own: true, medicines: [], settings: [] };
let current = samples[0];
let cards = [];

const within = (v, low, high) => v !== "" && Number.isFinite(Number(v)) && Number(v) > low && Number(v) <= high;
// A medicine that always goes to the doctor, or has no match, needs no price or dose.
const needsNumbers = (label) => Boolean(byLabel.get(label)?.generic);
const complete = (s) => !needsNumbers(s.pick) || within(s.perDay, 0, 12) && within(s.paid, 0, 100000)
  && within(s.size, 0, 1000) && Number.isInteger(Number(s.size));

function numberField(text, s, key, attrs) {
  const input = el("input", { type: "number", inputMode: "decimal", value: s[key], ...attrs });
  input.addEventListener("input", () => { s[key] = input.value; update(); });
  return el("label", { className: "field" }, text, input);
}

function medicineCard(m, s, i) {
  const card = el("article", { className: "med", id: `medicine-${i + 1}` }, el("h3", { textContent: m.name || "Name not readable" }));
  if (current.own) {
    const remove = el("button", { type: "button", className: "remove", textContent: "Remove", ariaLabel: `Remove ${m.name}` });
    remove.addEventListener("click", () => {
      mine.medicines.splice(i, 1);
      mine.settings.splice(i, 1);
      show();
      $("add-name").focus();
    });
    card.append(remove);
  }
  const numbers = el("div", { className: "numbers" },
    numberField("Tablets a day", s, "perDay", { min: 0, max: 12, step: 0.5 }),
    numberField("Price you pay (₹)", s, "paid", { min: 0, max: 100000, step: "any" }),
    numberField("Tablets in the pack", s, "size", { min: 1, max: 1000, step: 1, inputMode: "numeric" }));
  if (m.match === null) {
    const near = m.near.length ? ` Is it ${m.near.join(" or ")}?` : "";
    const select = el("select", {},
      el("option", { value: "", textContent: "Pick the name", disabled: true }),
      ...[NOT_LISTED, ...byLabel.keys()].map((n) => el("option", { value: n, textContent: n })));
    select.value = s.pick ?? "";
    select.addEventListener("change", () => { s.pick = select.value; update(); });
    card.append(
      el("p", { className: "ask", textContent: `This one is unclear. Look at the strip and pick the exact name.${near}` }),
      el("label", { className: "field pick" }, "Name on the strip", select));
  }
  const result = el("div", { className: "result" });
  card.append(numbers, result);
  return { card, numbers, result };
}

function showResult(card, x) {
  card.card.classList.toggle("doctor", x.status === "doctor");
  if (x.status === "saving") {
    card.result.replaceChildren(
      el("p", {}, el("strong", { textContent: x.generic.label })),
      el("p", { textContent: `₹${rupees(x.now)} now, ₹${rupees(x.later)} as a generic. ${x.note}` }),
      el("p", { className: "small", textContent: `Drug code ${x.generic.drug_code}. Price from ${x.generic.source}, ${x.generic.as_of}.` }));
  } else {
    card.result.replaceChildren(x.status === "doctor"
      ? el("p", {}, el("strong", { textContent: x.note })) : el("p", { textContent: x.note }));
  }
}

// Reading the saving aloud. The key and the wording are on the server, in netlify/functions/read-aloud.mjs.
const VOICE_PROBLEMS = {
  no_key: "The voice isn’t set up yet, so nothing can be read aloud. The rest of the page works as usual.",
  key_refused: "Sarvam did not accept this site’s key, so nothing can be read aloud right now.",
  no_credits: "This site’s Sarvam credits have run out, so nothing can be read aloud right now.",
  number_changed: "The translation changed the amount, so it is not read out. Try English.",
  busy: "The voice is busy. Try again in a minute.",
};
let voiceRequest = null, voiceClip = null;

function clearVoice() {
  voiceRequest?.abort();
  voiceRequest = null;
  $("voice-result").replaceChildren();
  $("voice-button").disabled = false;
  if (voiceClip) URL.revokeObjectURL(voiceClip);
  voiceClip = null;
}

async function readAloud() {
  clearVoice();
  const box = $("voice-result"), mine = voiceRequest = new AbortController();
  $("voice-button").disabled = true;
  box.replaceChildren(el("p", { className: "hint", textContent: "Sarvam is making the audio. This can take up to a minute…" }));
  const query = new URLSearchParams({ in: $("voice-language").value });
  for (const s of current.settings) {
    if (s.pick !== NOT_LISTED) query.append("m", [s.pick, s.perDay, s.paid, s.size].map(String).join("|"));
  }
  try {
    const r = await fetch(`/api/read-aloud?${query}`, { signal: mine.signal });
    const out = await r.json().catch(() => ({ problem: r.status === 429 ? "busy" : "failed" }));
    if (voiceRequest !== mine) return;
    if (!out.audio) {
      box.replaceChildren(el("p", { className: "voice-problem", textContent: VOICE_PROBLEMS[out.problem] ?? "The audio could not be made. Try again in a minute." }));
      return;
    }
    voiceClip = URL.createObjectURL(new Blob([Uint8Array.from(atob(out.audio), (c) => c.charCodeAt(0))], { type: "audio/wav" }));
    const player = el("audio", { controls: true, src: voiceClip });
    box.replaceChildren(el("p", { lang: out.language === "od-IN" ? "or-IN" : out.language, className: "spoken", textContent: out.text }), player,
      el("p", { className: "hint", textContent: `Voice by ${out.voice === "latest" ? "Sarvam’s latest TTS model" : "Sarvam Bulbul v3"}.${out.language === "en-IN" ? "" : " Translation by Sarvam Mayura."}` }));
    player.play().catch(() => {});  // some phones wait for a tap on the player
  } catch (e) {
    if (voiceRequest === mine) box.replaceChildren(el("p", { className: "voice-problem", textContent: "The audio could not be made. Check your connection and try again." }));
  } finally {
    if (voiceRequest === mine) $("voice-button").disabled = false;
  }
}

function showSaving(waiting, firstWaiting, lines) {
  const box = $("saving");
  if (!current.medicines.length) {
    box.replaceChildren(el("p", { className: "waiting", textContent: "Add your first medicine to see what you could save." }));
    return;
  }
  if (waiting) {
    box.replaceChildren(
      el("p", { className: "waiting", textContent: `${waiting} still to check. The saving shows once every medicine is checked.` }),
      el("a", { href: `#medicine-${firstWaiting + 1}`, textContent: `Check ${current.medicines[firstWaiting].name}` }));
    return;
  }
  const t = totals(lines);
  if (!t.counted) {
    box.replaceChildren(el("p", { className: "waiting", textContent: "No saving to show for these medicines." }));
    return;
  }
  const kept = Math.round(t.saving / t.now * 10);
  const strip = el("div", { className: "strip", ariaHidden: "true" },
    ...Array.from({ length: 10 }, (_, i) => el("span", { className: i < kept ? "tablet kept" : "tablet" })));
  box.replaceChildren(
    el("p", { className: "big", textContent: `₹${rupees(t.saving)}` }),
    el("p", { className: "compare", textContent: `You pay ₹${rupees(t.now)} now. As generics it would be ₹${rupees(t.later)}.` }),
    strip,
    el("p", { className: "hint", textContent: `Green tablets show the saving, about ${Math.round(t.saving / t.now * 100)}% of what you pay now.` }));
}

function update() {
  clearVoice();
  const settings = current.settings;
  let waiting = 0, firstWaiting = -1;
  const lines = [], shown = [];
  settings.forEach((s, i) => {
    const card = cards[i];
    card.numbers.hidden = !needsNumbers(s.pick);
    card.result.replaceChildren();
    card.card.classList.remove("doctor");
    if (s.pick === NOT_LISTED) {
      card.result.replaceChildren(el("p", { textContent: "No saving is shown for this medicine." }));
      return;
    }
    if (!s.pick || !complete(s)) {
      if (!waiting++) firstWaiting = i;
      if (s.pick) card.result.replaceChildren(el("p", { textContent: "Fill in all three boxes to see the saving." }));
      return;
    }
    lines.push(workOut(byLabel.get(s.pick), Number(s.perDay), Number(s.paid), Number(s.size), data.days));
    shown.push(card);
  });
  if (!waiting) lines.forEach((x, i) => showResult(shown[i], x));
  showSaving(waiting, firstWaiting, lines);
  $("words-section").hidden = waiting > 0 || !lines.length;
  $("voice").hidden = waiting > 0 || !totals(lines).counted;
  $("words").replaceChildren(...(waiting ? [] : plainSummary(lines, data.closing).map((t) => el("p", { textContent: t }))));
}

function show() {
  cards = current.medicines.map((m, i) => medicineCard(m, current.settings[i], i));
  $("medicines").replaceChildren(...cards.map((c) => c.card));
  $("columns").classList.toggle("own", current.own);
  $("add").hidden = !current.own;
  $("medicines-hint").textContent = current.own
    ? "Copy the price and the number of tablets from the strip or the bill."
    : "Change the dose, price or pack size and the saving updates.";
  $("sample-notice").hidden = current.own;
  const full = mine.medicines.length >= MOST_MEDICINES;
  for (const option of $("add-name").options) {
    option.disabled = option.value === "" || full || mine.medicines.some((m) => m.name === option.value);
  }
  $("add-name").value = "";
  $("add-note").textContent = full ? `This page takes up to ${MOST_MEDICINES} medicines at a time.` : "";
  update();
}

function open(set) {
  current = set;
  show();
}

// Adds the picked brand. The dose, price and pack size start empty, because a guess could mislead.
function addMedicine() {
  const name = $("add-name").value;
  if (name === NOT_LISTED) {
    $("add-note").textContent = `This page knows ${data.brands.length} brands so far. Show your strip at a Jan Aushadhi store or to your pharmacist, and ask for the same ingredients, strength and form.`;
    return;
  }
  mine.medicines.push({ name, match: name, near: [] });
  mine.settings.push({ pick: name, perDay: "", paid: "", size: "" });
  show();
  const card = cards.at(-1);
  (needsNumbers(name) ? card.numbers.querySelector("input") : $("add-name")).focus();
}

$("voice-language").append(...Object.keys(data.languages).map((n) => el("option", { value: n, textContent: n })));
$("voice-language").value = "Hindi";
$("voice-language").addEventListener("change", clearVoice);
$("voice-button").addEventListener("click", readAloud);

$("add-name").append(el("option", { value: "", textContent: "Pick the name on the strip" }),
  ...[...byLabel.keys(), NOT_LISTED].map((n) => el("option", { value: n, textContent: n })));
$("add-name").addEventListener("change", addMedicine);

const choices = [["Enter my own medicines", mine], ...data.samples.map((s, i) => [`Sample: ${s.title}`, samples[i]])];
$("samples").append(...choices.map(([title, set], i) => {
  const input = el("input", { type: "radio", name: "sample", value: i, checked: set === current });
  input.addEventListener("change", () => open(set));
  return el("label", { className: "choice" }, input, el("span", { textContent: title }));
}));
open(current);
