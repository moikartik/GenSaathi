"""Builds site/data.js and netlify/reader.js from the GenSaathi app, so the web page uses the app's own rules.

Run with: python web/build.py

The app's Python code does every match, safety check and name lookup here. The page only
does the arithmetic on the price, pack size and dose that a visitor can edit.
"""
import json
import sys
from hashlib import sha256
from pathlib import Path

app = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(app))

from gensaathi.config import APP_NAME, TAGLINE  # noqa: E402
from gensaathi.matching import FILLER, _split, _written_strengths, find_generic, load_brands, load_catalogue, resolve, suggestions  # noqa: E402
from gensaathi.reader_rules import ASK, DEFAULT_MODEL, INSTRUCTIONS, SCHEMA  # noqa: E402
from gensaathi.safety import doctor_reason  # noqa: E402
from gensaathi.savings import DAYS, TIMES, doses_per_day  # noqa: E402
from gensaathi.sarvam import CLOSING, LANGUAGES, describe  # noqa: E402

brands = load_brands(app / "data/brands.csv")
catalogue = load_catalogue(app / "data/jan_aushadhi.csv")
samples = json.loads((app / "data/sample_prescriptions.json").read_text(encoding="utf-8"))


def product(b):
    reason, g = doctor_reason(b), find_generic(b, catalogue)
    generic = None if reason or g is None else {
        "label": g.label, "mrp": g.mrp, "pack_size": g.pack_size,
        "drug_code": g.drug_code, "source": g.source, "as_of": g.as_of, "is": describe(g)}
    return {"label": b.label, "doctor": reason, "generic": generic, "is": describe(b)}


def row(m):
    """The same check that app.py makes before it trusts a name."""
    found = resolve(m["name_as_written"], m.get("strength"), brands)
    if found and m.get("form") and m["form"].casefold().rstrip("s") != found.form:
        found = None
    unclear = found is None or m["legibility"] != "clear" or bool(m.get("other_possible_names"))
    return {"name": m["name_as_written"], "match": None if unclear else found.label,
            "near": suggestions(m["name_as_written"], brands) if unclear else [],
            "per_day": doses_per_day(m["how_often"]), "paid": m.get("paid"), "pack_size": m.get("pack_size")}


data = {"app": APP_NAME, "tagline": TAGLINE, "days": DAYS, "closing": CLOSING, "languages": LANGUAGES,
        "brands": [product(b) for b in brands],
        "samples": [{"title": s["title"], "medicines": [row(m) for m in s["medicines"]]} for s in samples]}
out = Path(__file__).resolve().parent / "site/data.js"
out.write_text("// Made by build.py. Do not edit by hand.\nexport default "
               + json.dumps(data, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")

# The made-up test pages, for site/test.html.
pages = sorted((app / "accuracy/photos").glob("*.png"))
(out.parent / "test-pages").mkdir(exist_ok=True)
for i, page in enumerate(pages, 1):
    (out.parent / f"test-pages/{i}.png").write_bytes(page.read_bytes())

# What only the photo function needs: what the reader is told, and every way each brand's strength may be written.
reader = {"model": DEFAULT_MODEL, "ask": ASK, "instructions": INSTRUCTIONS, "schema": SCHEMA,
          # The made-up test pages, by content. They are all that a free key may read.
          "samples": sorted(sha256(p.read_bytes()).hexdigest() for p in pages),
          "filler": sorted(FILLER), "times": TIMES,
          "brands": [{"label": b.label, "form": b.form, "words": sorted(_split(b.label)[0]),
                      "strengths": {u or "none": [sorted(n) for n in _written_strengths(b, u)]
                                    for u in (None, "mcg", "mg", "g")}} for b in brands]}
(out.parent.parent / "netlify/reader.js").write_text(
    "// Made by build.py. Do not edit by hand.\nexport default "
    + json.dumps(reader, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")
print(f"Wrote {out.name}: {len(data['brands'])} brands, {len(data['samples'])} samples")
