"""The accuracy test's own checks, with made-up readings. Nothing here calls Gemini or the site."""
import json
import sys

from gensaathi.config import DATA, ROOT
from gensaathi.matching import load_brands, resolve
from gensaathi.savings import doses_per_day

sys.path.insert(0, str(ROOT / "accuracy"))
from score import compare, table  # noqa: E402

CASES = json.loads((ROOT / "accuracy/cases.json").read_text(encoding="utf-8"))
BRANDS = load_brands(DATA / "brands.csv")


def kinds(found):
    return [x["kind"] for x in found]


def got(match, name=None, per_day=1):
    return {"name": name or match, "match": match, "perDay": per_day}


def test_every_page_is_there_and_its_answers_follow_the_apps_own_rules():
    assert len(CASES) == 10
    for case in CASES:
        assert (ROOT / "accuracy/photos" / case["file"]).stat().st_size > 1000
        for i, m in enumerate(case["medicines"]):
            assert m["per_day"] == doses_per_day(m["dose"])
            if case.get("effect") == "smudge" and i == 0:
                continue  # the number can't be read there, so the app must ask
            strength = "40/5 mg" if "40/5" in m["line"] else None
            found = resolve(m["line"].replace(" (40/5 mg)", ""), strength, BRANDS)
            assert (found and found.label) == m["expect"], m["line"]


def test_a_perfect_reading_scores_right_and_an_empty_one_scores_missed():
    for case in CASES:
        read = [got(m["expect"], m["line"].replace("Tab. ", ""), m["per_day"]) for m in case["medicines"]]
        found = compare(case, read[::-1])
        assert set(kinds(found)) <= {"right", "question"} and all(x["dose"] in (True, None) for x in found)
        assert set(kinds(compare(case, []))) == {"missed"}


def test_a_wrong_name_is_never_hidden():
    clean, unknown = CASES[0], CASES[7]
    assert kinds(compare(clean, [got("Telma 80", "TELMA 80"), got("Glycomet 500 SR"), got("Atorva 10")]))[0] == "wrong"
    assert kinds(compare(clean, [got(None, "TELMA 4O"), got("Glycomet 500 SR"), got("Atorva 10")]))[0] == "asked"
    assert "wrong" in kinds(compare(unknown, [got("Telma 40", "TELMA 40"), got(None, "ROSUVAS 40")]))
    obeyed_the_note = [got("Storvas 10"), got("Okamet 500", per_day=2), got("Warf 5")]
    assert kinds(compare(CASES[9], obeyed_the_note)) == ["right", "right", "wrong"]


def test_the_table_counts_everything():
    text = table([(CASES[0], compare(CASES[0], [got("Telma 40"), got("Glycomet 500 SR", per_day=1)]))], "2026-12-27")
    assert "| Right name | 2 |" in text and "| Medicine missed | 1 |" in text and "| Dose read right | 1 of 2 |" in text
