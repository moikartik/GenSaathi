"""Opens the real screen in sample mode."""
from streamlit.testing.v1 import AppTest

from gensaathi.config import ROOT


def start(monkeypatch):
    monkeypatch.setenv("SAMPLE_MODE", "1")
    return AppTest.from_file(str(ROOT / "app.py"), default_timeout=30).run()


def test_first_sample_shows_the_saving(monkeypatch):
    at = start(monkeypatch)
    assert not at.exception
    assert [m.value for m in at.metric] == ["₹720", "₹123", "₹597"]
    assert "made-up sample figures" in at.warning[0].value


def test_unclear_name_holds_back_the_saving_until_picked(monkeypatch):
    at = start(monkeypatch)
    at.main.selectbox[0].select("Thyroid, acidity and one unclear name").run()
    assert not at.metric and "still to check" in at.info[0].value
    next(s for s in at.selectbox if s.label == "Name on the strip").select("Amlong 5").run()
    assert not at.exception and at.metric[2].value == "₹339"
    assert any("without your doctor" in e.value for e in at.error)
