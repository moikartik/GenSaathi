// The arithmetic and wording from gensaathi/savings.py and gensaathi/sarvam.py.

// Rounds to 2 places the way Python does: exact halves go to the even digit.
export function round2(x) {
  const eighths = x * 8;
  if (Number.isInteger(eighths) && eighths % 2 !== 0) {
    const low = Math.floor(x * 100);
    return (low % 2 === 0 ? low : low + 1) / 100;
  }
  return Number(x.toFixed(2));
}

export const rupees = (x) => x.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");

export function workOut(brand, perDay, paid, packSize, days) {
  if (brand.doctor) return { brand: brand.label, status: "doctor", note: brand.doctor };
  const g = brand.generic;
  if (!g) {
    return { brand: brand.label, status: "no_match",
      note: "No medicine in the list has the same ingredients, strength, form and release type." };
  }
  const now = round2(paid / packSize * perDay * days);
  const later = round2(g.mrp / g.pack_size * perDay * days);
  if (later >= now) {
    return { brand: brand.label, status: "no_saving", note: "The generic would not cost you less.", generic: g, now, later };
  }
  return { brand: brand.label, status: "saving", generic: g, now, later, saving: round2(now - later),
    note: "Same ingredients, strength, form and release type." };
}

export function totals(lines) {
  const counted = lines.filter((x) => x.status === "saving");
  const sum = (key) => round2(counted.reduce((t, x) => t + x[key], 0));
  return { now: sum("now"), later: sum("later"), saving: sum("saving"), counted: counted.length };
}

export function plainSummary(lines, closing) {
  const out = lines.map((x) => x.status === "saving"
    ? `${x.brand}: the Jan Aushadhi match is ${x.generic.label}. ` +
      `It costs ${rupees(x.later)} rupees a month instead of ${rupees(x.now)}.`
    : `${x.brand}: ${x.note}`);
  const t = totals(lines);
  if (t.counted) out.push(`You could save ${rupees(t.saving)} rupees a month.`);
  return [...out, closing];
}
