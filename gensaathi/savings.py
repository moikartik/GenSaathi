"""Turns confirmed medicines into a monthly saving."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

from .matching import Product, find_generic
from .safety import doctor_reason

DAYS = 30
TIMES = {"od": 1, "once a day": 1, "once daily": 1, "bd": 2, "twice a day": 2, "twice daily": 2,
         "tds": 3, "three times a day": 3}


def doses_per_day(text: Optional[str]) -> Optional[float]:
    """Reads 1-0-1 and a few plain phrases. Anything else is left for the user to fill in."""
    text = (text or "").strip().casefold()
    if re.fullmatch(r"\d(\s*-\s*\d){2,3}", text):
        return float(sum(int(n) for n in re.findall(r"\d", text))) or None
    return float(TIMES[text]) if text in TIMES else None


@dataclass
class Line:
    brand: str
    status: str  # saving, no_saving, doctor, no_match
    note: str
    generic: Optional[Product] = None
    now: Optional[float] = None
    later: Optional[float] = None

    @property
    def saving(self) -> float:
        return round(self.now - self.later, 2) if self.status == "saving" else 0.0


def work_out(product: Product, per_day: float, paid: float, pack_size: int,
             catalogue: list[Product]) -> Line:
    reason = doctor_reason(product)
    if reason:
        return Line(product.label, "doctor", reason)
    generic = find_generic(product, catalogue)
    if generic is None:
        return Line(product.label, "no_match",
                    "No medicine in the list has the same ingredients, strength, form and release type.")
    if per_day <= 0 or paid <= 0 or pack_size <= 0:
        raise ValueError("The dose, price and pack size must be more than zero.")
    now = round(paid / pack_size * per_day * DAYS, 2)
    later = round(generic.mrp / generic.pack_size * per_day * DAYS, 2)
    if later >= now:
        return Line(product.label, "no_saving", "The generic would not cost you less.", generic, now, later)
    return Line(product.label, "saving", "Same ingredients, strength, form and release type.", generic, now, later)


def totals(lines: list[Line]) -> dict:
    counted = [x for x in lines if x.status == "saving"]
    return {"now": round(sum(x.now for x in counted), 2), "later": round(sum(x.later for x in counted), 2),
            "saving": round(sum(x.saving for x in counted), 2), "counted": len(counted)}
