import data from "./data.js";
import { plainSummary, rupees, totals, workOut } from "./core.js";

const NOT_LISTED = "Not in this list";
const byLabel = new Map(data.brands.map((b) => [b.label, b]));
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// What the visitor has set, kept for each sample while the page is open.
const state = data.samples.map((s) => s.medicines.map((m) => ({
  pick: m.match, perDay: m.per_day ?? "", paid: m.paid ?? "", size: m.pack_size ?? "",
})));
let current = 0;
let cards = [];

const within = (v, low, high) => v !== "" && Number.isFinite(Number(v)) && Number(v) > low && Number(v) <= high;
const complete = (s) => within(s.perDay, 0, 12) && within(s.paid, 0, 100000)
  && within(s.size, 0, 1000) && Number.isInteger(Number(s.size));

function numberField(text, s, key, attrs) {
  const input = el("input", { type: "number", inputMode: "decimal", value: s[key], ...attrs });
  input.addEventListener("input", () => { s[key] = input.value; update(); });
  return el("label", { className: "field" }, text, input);
}

function medicineCard(m, s, i) {
  const card = el("article", { className: "med", id: `medicine-${i + 1}` }, el("h3", { textContent: m.name || "Name not readable" }));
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

function showSaving(waiting, firstWaiting, lines) {
  const box = $("saving");
  if (waiting) {
    box.replaceChildren(
      el("p", { className: "waiting", textContent: `${waiting} still to check. The saving shows once every medicine is checked.` }),
      el("a", { href: `#medicine-${firstWaiting + 1}`, textContent: `Check ${data.samples[current].medicines[firstWaiting].name}` }));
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
  const settings = state[current];
  let waiting = 0, firstWaiting = -1;
  const lines = [], shown = [];
  settings.forEach((s, i) => {
    const card = cards[i];
    card.numbers.hidden = !s.pick || s.pick === NOT_LISTED;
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
  $("words-section").hidden = waiting > 0;
  $("words").replaceChildren(...(waiting ? [] : plainSummary(lines, data.closing).map((t) => el("p", { textContent: t }))));
}

function open(index) {
  current = index;
  cards = data.samples[index].medicines.map((m, i) => medicineCard(m, state[index][i], i));
  $("medicines").replaceChildren(...cards.map((c) => c.card));
  update();
}

$("samples").append(...data.samples.map((s, i) => {
  const input = el("input", { type: "radio", name: "sample", value: i, checked: i === 0 });
  input.addEventListener("change", () => open(i));
  return el("label", { className: "choice" }, input, el("span", { textContent: s.title }));
}));
open(0);
