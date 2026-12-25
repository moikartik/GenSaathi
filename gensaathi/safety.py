"""Medicines that never get a swap or a saving here. The doctor decides."""
from .matching import Product

# Small changes in dose or brand can matter for these, so the app only says to ask the doctor.
ALWAYS_ASK_DOCTOR = {
    "thyroxine": "thyroid medicine",
    "warfarin": "blood thinner",
    "acenocoumarol": "blood thinner",
    "phenytoin": "epilepsy medicine",
    "carbamazepine": "epilepsy medicine",
    "sodium valproate": "epilepsy medicine",
    "lithium carbonate": "mood medicine",
    "digoxin": "heart medicine",
    "theophylline": "breathing medicine",
    "ciclosporin": "transplant medicine",
    "tacrolimus": "transplant medicine",
}


def doctor_reason(product: Product) -> str | None:
    for name in sorted(product.names):
        if name in ALWAYS_ASK_DOCTOR:
            return (f"This is a {ALWAYS_ASK_DOCTOR[name]} where a small change can matter. "
                    "Do not switch it without your doctor.")
    return None
