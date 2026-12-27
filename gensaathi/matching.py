"""Exact matching. A swap needs the same ingredients, strength, form and release type.

There is no fuzzy matching here. A near miss is offered to the user as a question.
"""
from __future__ import annotations

import csv
import difflib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

# Only names for the same thing. Metoprolol succinate and tartrate stay different on purpose.
ALIASES = {
    "metformin hydrochloride": "metformin",
    "amlodipine besylate": "amlodipine",
    "amlodipine besilate": "amlodipine",
    "atorvastatin calcium": "atorvastatin",
    "rosuvastatin calcium": "rosuvastatin",
    "pantoprazole sodium": "pantoprazole",
    "levothyroxine": "thyroxine",
    "levothyroxine sodium": "thyroxine",
    "levo-thyroxine": "thyroxine",
    "thyroxine sodium": "thyroxine",
    "warfarin sodium": "warfarin",
    "phenytoin sodium": "phenytoin",
}
FILLER = {"tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules", "t", "mg", "mcg", "g", "ip"}
UNIT = re.compile(r"\d\s*(mcg|mg|g)\b")
TO_MCG = {"mcg": 1.0, "mg": 1000.0, "g": 1_000_000.0}


@dataclass(frozen=True)
class Product:
    label: str
    ingredients: frozenset  # of (name, strength in mcg)
    form: str
    release: str
    pack_size: Optional[int] = None
    mrp: Optional[float] = None
    source: str = ""
    as_of: str = ""
    drug_code: str = ""

    @property
    def names(self) -> set[str]:
        return {name for name, _ in self.ingredients}


def parse_ingredients(text: str) -> frozenset:
    out = set()
    for part in text.split("+"):
        found = re.fullmatch(r"\s*(.+?)\s+([\d.]+)\s*(mcg|mg|g)\s*", part, re.I)
        if not found:
            raise ValueError(f"Cannot read the ingredient {part!r}")
        name = re.sub(r"\s+", " ", found[1].casefold())
        out.add((ALIASES.get(name, name), round(float(found[2]) * TO_MCG[found[3].lower()], 3)))
    return frozenset(out)


def load_brands(path: str | Path) -> list[Product]:
    with open(path, newline="", encoding="utf-8") as f:
        return [Product(r["label"], parse_ingredients(r["ingredients"]), r["form"], r["release"])
                for r in csv.DictReader(f)]


def load_catalogue(path: str | Path) -> list[Product]:
    """The Jan Aushadhi list. Rows with no price are skipped: the official site lists
    products whose price is still under process as zero."""
    with open(path, newline="", encoding="utf-8") as f:
        return [Product(r["generic_name"], parse_ingredients(r["ingredients"]), r["form"], r["release"],
                        int(r["pack_size"]), float(r["mrp"]), r["source"], r["as_of"], r["drug_code"])
                for r in csv.DictReader(f) if float(r["mrp"]) > 0 and int(r["pack_size"]) > 0]


def _split(text: str) -> tuple[set[str], set[float]]:
    parts = re.findall(r"\d+(?:\.\d+)?|[a-z]+", (text or "").casefold())
    words = {p for p in parts if p[0].isalpha()} - FILLER
    return words, {float(p) for p in parts if p[0].isdigit()}


def _strength_numbers(product: Product, unit: Optional[str]) -> set[float]:
    """The strengths as printed: in the unit written, or in the usual unit of each ingredient."""
    if unit:
        return {mcg / TO_MCG[unit] for _, mcg in product.ingredients}
    return {mcg / 1000 if mcg >= 1000 else mcg for _, mcg in product.ingredients}


def _written_strengths(product: Product, unit: Optional[str]) -> list[set[float]]:
    """The strength as the ingredients give it. A few brands print another number: Metolar XR 50 holds
    47.5 mg of metoprolol succinate. Only for those, the number in the brand name counts too."""
    given, printed = _strength_numbers(product, unit), _split(product.label)[1]
    if printed and not UNIT.search(product.label.casefold()) and printed != _strength_numbers(product, None):
        return [given, printed, given | printed]
    return [given]


def resolve(name: Optional[str], strength: Optional[str], brands: list[Product]) -> Optional[Product]:
    """The one known medicine that fits every word and number written. Otherwise None."""
    words, numbers = _split(name or "")
    numbers |= _split(strength or "")[1]
    units = set(UNIT.findall(f"{name or ''} {strength or ''}".casefold()))
    if not words or not numbers or len(units) > 1:
        return None
    unit = units.pop() if units else None
    hits = [b for b in brands if _split(b.label)[0] == words and numbers in _written_strengths(b, unit)]
    return hits[0] if len(hits) == 1 else None


def suggestions(name: Optional[str], brands: list[Product], limit: int = 3) -> list[str]:
    """Names to ask the user about. Never used as an answer."""
    labels = {b.label.casefold(): b.label for b in brands}
    return [labels[k] for k in difflib.get_close_matches((name or "").casefold(), list(labels), limit, 0.6)]


def find_generic(product: Product, catalogue: list[Product]) -> Optional[Product]:
    """The cheapest per tablet with the same ingredients, strength, form and release type."""
    same = [g for g in catalogue if (g.ingredients, g.form, g.release)
            == (product.ingredients, product.form, product.release)]
    return min(same, key=lambda g: g.mrp / g.pack_size, default=None)
