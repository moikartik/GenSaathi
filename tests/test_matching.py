import pytest

from gensaathi.config import DATA
from gensaathi.matching import find_generic, load_brands, load_catalogue, parse_ingredients, resolve, suggestions

BRANDS = load_brands(DATA / "brands.csv")
LIST = load_catalogue(DATA / "jan_aushadhi_sample.csv")


def get(name, strength=None):
    p = resolve(name, strength, BRANDS)
    return p.label if p else None


@pytest.mark.parametrize("name, strength, label", [
    ("Telma 40", "40 mg", "Telma 40"), ("Tab. TELMA", "40mg", "Telma 40"), ("Glycomet SR 500", None, "Glycomet 500 SR"),
    ("Glycomet 500", "500 mg", "Glycomet 500"), ("Telma AM", "40/5 mg", "Telma AM"),
    ("Thyronorm", "50 mcg", "Thyronorm 50"), ("Amlong 5", "5 mg", "Amlong 5"),
])
def test_exact_names_resolve(name, strength, label):
    assert get(name, strength) == label


@pytest.mark.parametrize("name, strength", [
    ("Telma", None), ("Telma 80", "80 mg"), ("Telma 40", "80 mg"), ("Telna 40", "40 mg"), ("Glycomet XR 500", None),
    ("Thyronorm", "50 mg"), ("Telma AM", None), (None, "40 mg"), ("", ""),
])
def test_anything_else_is_a_question_not_a_guess(name, strength):
    assert get(name, strength) is None


def test_near_names_are_only_suggested():
    assert "Amlong 5" in suggestions("Amlonq 5", BRANDS)


def test_same_salt_different_release_never_match():
    plain = find_generic(resolve("Glycomet 500", None, BRANDS), LIST)
    slow = find_generic(resolve("Glycomet 500 SR", None, BRANDS), LIST)
    assert (plain.release, slow.release) == ("immediate", "prolonged")


def test_capsule_does_not_match_tablet():
    assert find_generic(resolve("Metolar XR 50", None, BRANDS), LIST) is None


def test_combination_does_not_match_single():
    assert len(find_generic(resolve("Telma AM", "40/5", BRANDS), LIST).ingredients) == 2


def test_units_and_salts():
    assert parse_ingredients("levothyroxine 0.05 mg") == parse_ingredients("thyroxine sodium 50 mcg")
    assert parse_ingredients("metoprolol succinate 50 mg") != parse_ingredients("metoprolol tartrate 50 mg")


def test_zero_price_rows_are_left_out(tmp_path):
    f = tmp_path / "x.csv"
    f.write_text("generic_name,ingredients,form,release,pack_size,mrp,source,as_of\nA,a 5 mg,tablet,immediate,10,0,x,y\n")
    assert load_catalogue(f) == []
