"""Checks the page's numbers and words against the Python app. Needs Node.

Run with: python web/tests/check_same_as_app.py
"""
import json
import random
import subprocess
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
app = here.parent.parent
sys.path.insert(0, str(app))
from gensaathi.matching import load_brands, load_catalogue  # noqa: E402
from gensaathi.sarvam import plain_summary, rupees  # noqa: E402
from gensaathi.savings import doses_per_day, totals, work_out  # noqa: E402

brands = load_brands(app / "data/brands.csv")
by_label = {b.label: b for b in brands}
catalogue = load_catalogue(app / "data/jan_aushadhi.csv")
samples = json.loads((app / "data/sample_prescriptions.json").read_text(encoding="utf-8"))

cases = []
for s in samples:  # every sample, with every possible answer for an unclear name
    for pick in by_label:
        cases.append([[m["name_as_written"] if m["name_as_written"] in by_label else pick,
                       doses_per_day(m["how_often"]), m["paid"], m["pack_size"]] for m in s["medicines"]])
rng = random.Random(1)
for _ in range(20000):
    cases.append([[rng.choice(brands).label, rng.randint(1, 24) / 2, rng.randint(1, 50000) / 100,
                   rng.choice([1, 4, 8, 10, 14, 15, 16, 30, 32, 100])] for _ in range(rng.randint(1, 4))])

want = []
for c in cases:
    lines = [work_out(by_label[n], float(d), float(p), k, catalogue) for n, d, p, k in c]
    t = totals(lines)
    want.append([[x.status for x in lines], [rupees(t[k]) for k in ("now", "later", "saving")], plain_summary(lines)])

site = (here.parent / "site").as_uri()
js = (f'import data from "{site}/data.js"; import {{ workOut, totals, plainSummary, rupees }} from "{site}/core.js";'
      'import { readFileSync } from "node:fs";'
      'const by = Object.fromEntries(data.brands.map(b => [b.label, b]));'
      'console.log(JSON.stringify(JSON.parse(readFileSync(0)).map(c => {'
      'const lines = c.map(([n, d, p, k]) => workOut(by[n], d, p, k, data.days)); const t = totals(lines);'
      'return [lines.map(x => x.status), [t.now, t.later, t.saving].map(rupees), plainSummary(lines, data.closing).join(" ")];'
      '})));')
got = json.loads(subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(cases),
                                capture_output=True, text=True, check=True).stdout)
bad = [(c, w, g) for c, w, g in zip(cases, want, got) if w != g]
for b in bad[:3]:
    print(b)
print(f"{len(cases)} cases, {len(bad)} different")
sys.exit(bool(bad))
