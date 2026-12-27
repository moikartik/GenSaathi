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

// The Sarvam buttons. The key and the wording are on the server, in web/netlify.
const PROBLEMS = {
  no_key: "Sarvam isn’t set up on this site yet. The rest of the page works as usual.",
  key_refused: "Sarvam did not accept this site’s key, so this can’t run right now.",
  no_credits: "This site’s Sarvam credits have run out, so this can’t run right now.",
  number_changed: "The translation changed a number, so it is not used. Try English.",
  busy: "Sarvam is busy. Try again in a minute.",
};
const FAILED = "That did not work. Check your connection and try again in a minute.";
const blocked = new Map();  // brands whose match Prism was not sure of, with the note to show
const htmlLanguage = (code) => (code === "od-IN" ? "or-IN" : code);
let voiceClip = null;

// One button that asks the server. `reset` stops it and clears its box.
function serverButton(name, job, waitingText, show, wanted = () => true) {
  const button = $(`${name}-button`), box = $(`${name}-result`);
  let request = null;
  const reset = () => { request?.abort(); request = null; box.replaceChildren(); button.disabled = false; };
  button.addEventListener("click", async () => {
    reset();
    const mine = request = new AbortController();
    button.disabled = true;
    box.replaceChildren(el("p", { className: "hint", textContent: waitingText }));
    const query = new URLSearchParams({ do: job, in: $("language").value });
    for (const s of current.settings) {
      if (s.pick === NOT_LISTED || !wanted(s.pick)) continue;
      query.append("m", (needsNumbers(s.pick) ? [s.pick, s.perDay, s.paid, s.size] : [s.pick, "", "", ""]).join("|"));
    }
    let out;
    try {
      const r = await fetch(`/api/sarvam?${query}`, { signal: mine.signal });
      out = await r.json().catch(() => ({ problem: r.status === 429 ? "busy" : "failed" }));
    } catch { out = { problem: "failed" }; }
    if (request !== mine) return;
    request = null;
    button.disabled = false;
    box.replaceChildren();
    if (out.problem) box.append(el("p", { className: "server-problem", textContent: PROBLEMS[out.problem] ?? FAILED }));
    else show(out, box);
  });
  return reset;
}

const clearExplanation = serverButton("explain", "explain", "Sarvam is checking the matches and writing this in simple words. This can take up to a minute…", (out, box) => {
  if (out.blocked.length) {
    out.blocked.forEach((brand) => blocked.set(brand, out.note));
    update();
  }
  $("words").replaceChildren(...out.parts.map((t) => el("p", { lang: htmlLanguage(out.language), textContent: t })));
  const made = [
    out.checked ? (out.blocked.length ? `Sarvam Prism was not sure of ${out.blocked.join(" and ")}, so it is left out of the saving.`
      : `Sarvam Prism agreed with ${out.checked === 1 ? "the match" : `all ${out.checked} matches`}.`) : "",
    !out.asked ? "" : out.written === out.asked ? "Written by Sarvam-105B."
      : out.written ? "Written by Sarvam-105B, except where its wording lost a fact. Those lines are the page’s own."
        : "This is the page’s own wording, because Sarvam-105B gave none that kept the facts.",
    out.language === "en-IN" ? "" : "Translated by Sarvam Mayura."];
  box.append(el("p", { className: "hint", textContent: made.filter(Boolean).join(" ") }));
});

const stopVoice = serverButton("voice", "read-aloud", "Sarvam is making the audio. This can take up to a minute…", (out, box) => {
  voiceClip = URL.createObjectURL(new Blob([Uint8Array.from(atob(out.audio), (c) => c.charCodeAt(0))], { type: "audio/wav" }));
  const player = el("audio", { controls: true, src: voiceClip });
  box.append(el("p", { lang: htmlLanguage(out.language), className: "spoken", textContent: out.text }), player,
    el("p", { className: "hint", textContent: `Voice by ${out.voice === "latest" ? "Sarvam’s latest TTS model" : "Sarvam Bulbul v3"}.${out.language === "en-IN" ? "" : " Translation by Sarvam Mayura."}` }));
  player.play().catch(() => {});  // some phones wait for a tap on the player
}, (label) => !blocked.has(label));  // the voice must say the same saving as the page

function clearSarvam() {
  clearExplanation();
  stopVoice();
  if (voiceClip) URL.revokeObjectURL(voiceClip);
  voiceClip = null;
}

// The result for one medicine. A match that Prism was not sure of is taken away.
function result(s) {
  const x = workOut(byLabel.get(s.pick), Number(s.perDay), Number(s.paid), Number(s.size), data.days);
  return x.status === "saving" && blocked.has(x.brand) ? { brand: x.brand, status: "no_match", note: blocked.get(x.brand) } : x;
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
  clearSarvam();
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
    lines.push(result(s));
    shown.push(card);
  });
  // A doctor's warning shows at once. The savings wait until every medicine is checked.
  lines.forEach((x, i) => { if (!waiting || x.status === "doctor") showResult(shown[i], x); });
  showSaving(waiting, firstWaiting, lines);
  $("words-section").hidden = waiting > 0 || !lines.length;
  $("voice-button").hidden = !totals(lines).counted;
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
  $("photo-result").replaceChildren();
  const full = mine.medicines.length >= MOST_MEDICINES;
  for (const option of $("add-name").options) {
    option.disabled = option.value === "" || full || mine.settings.some((s) => s.pick === option.value && s.pick !== NOT_LISTED);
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

$("language").append(...Object.keys(data.languages).map((n) => el("option", { value: n, textContent: n })));
$("language").value = "Hindi";
$("language").addEventListener("change", update);

// Reading a photo. It is offered only when the site has a key for it.
const PHOTO_PROBLEMS = {
  no_photo_key: "Photo reading isn’t set up on this site yet. Pick each name from the list instead.",
  photo_no_credit: "This site has no Gemini credit left, so photos can’t be read right now.",
  photo_key_refused: "Google did not accept this site’s key, so photos can’t be read right now.",
  samples_only: "Photo reading isn’t open to visitors yet. Pick each name from the list instead.",
  too_large: "This photo is too large. Take it again from a little further away.",
  not_a_photo: "Use a JPG, PNG or WebP photo.",
  nothing_found: "No medicines were found. Try a clearer photo of a printed prescription or bill.",
  busy: "Photo reading is busy. Try again in a minute.",
};

// Shrinks the photo here, so it uploads quickly and stays readable.
async function shrink(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
}

async function readPhoto() {
  const file = $("photo-file").files[0], button = $("photo-button");
  if (!file) return;
  const tell = (text, className) => $("photo-result").replaceChildren(el("p", { className, textContent: text }));
  button.disabled = true;
  tell("Reading the photo. This can take up to a minute…", "hint");
  let out;
  try {
    const photo = await shrink(file).catch(() => null);
    if (!photo) out = { problem: "not_a_photo" };
    else {
      const r = await fetch("/api/read-photo", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: photo });
      out = await r.json().catch(() => ({ problem: r.status === 429 ? "busy" : "failed" }));
    }
  } catch { out = { problem: "failed" }; }
  button.disabled = false;
  if (out.problem) return tell(PHOTO_PROBLEMS[out.problem] ?? FAILED, "server-problem");

  let added = 0, left = out.more;
  for (const m of out.medicines) {
    if (m.match && mine.settings.some((s) => s.pick === m.match)) continue;
    if (mine.medicines.length >= MOST_MEDICINES) { left++; continue; }
    mine.medicines.push(m);
    mine.settings.push({ pick: m.match, perDay: m.perDay ?? "", paid: "", size: "" });
    added++;
  }
  $("photo-file").value = "";
  button.disabled = true;
  if (current === mine) show();
  tell(`${added === 1 ? "1 medicine" : `${added} medicines`} added from the photo.${left ? ` ${left} more did not fit on this page.` : ""} Check each name and dose against the paper. Then fill in the price and the number of tablets.`, "photo-done");
}
$("photo-file").addEventListener("change", () => { $("photo-button").disabled = !$("photo-file").files.length; });
$("photo-button").addEventListener("click", readPhoto);
fetch("/api/photo-ready").then((r) => r.json()).then((x) => { $("photo").hidden = !x.ready; }).catch(() => {});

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
