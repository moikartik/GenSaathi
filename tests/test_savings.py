import pytest

from gensaathi.config import DATA
from gensaathi.matching import load_brands, load_catalogue
from gensaathi.savings import doses_per_day, totals, work_out

BY = {b.label: b for b in load_brands(DATA / "brands.csv")}
LIST = load_catalogue(DATA / "jan_aushadhi.csv")


@pytest.mark.parametrize("text, n", [("1-0-1", 2), ("1-1-1-1", 4), ("BD", 2), ("once a day", 1),
                                     ("as needed", None), (None, None), ("0-0-0", None)])
def test_doses(text, n):
    assert doses_per_day(text) == n


@pytest.mark.parametrize("brand", ["Thyronorm 50", "Warf 5", "Eptoin 100"])
def test_doctor_only_medicines_have_no_saving(brand):
    x = work_out(BY[brand], 1, 500, 10, LIST)
    assert x.status == "doctor" and x.saving == 0 and x.generic is None
    assert totals([x])["counted"] == 0


def test_monthly_saving():
    x = work_out(BY["Telma 40"], 1, 90, 10, LIST)
    assert (x.now, x.later, x.saving) == (270, 37.14, 232.86)


def test_dearer_generic_is_not_a_saving():
    assert work_out(BY["Telma 40"], 1, 5, 10, LIST).status == "no_saving"


def test_no_match_is_left_out_of_the_total():
    lines = [work_out(BY["Metolar XR 50"], 1, 100, 10, LIST), work_out(BY["Atorva 10"], 1, 70, 10, LIST)]
    assert totals(lines) == {"now": 210, "later": 27.24, "saving": 182.76, "counted": 1}


def test_zero_values_are_refused():
    with pytest.raises(ValueError):
        work_out(BY["Telma 40"], 0, 90, 10, LIST)
