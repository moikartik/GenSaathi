"""Made-up replies only. Nothing here calls Gemini or Sarvam."""
import base64
from types import SimpleNamespace as NS

import pytest

from gensaathi.config import DATA
from gensaathi.matching import load_brands, load_catalogue
from gensaathi.reader import Medicine, Prescription, read_prescription
from gensaathi.reader_rules import SCHEMA
from gensaathi.sarvam import CLOSING, Sarvam, _pieces, numbers_ok, plain_summary
from gensaathi.savings import work_out

BY = {b.label: b for b in load_brands(DATA / "brands.csv")}
LIST = load_catalogue(DATA / "jan_aushadhi.csv")
LINES = [work_out(BY["Telma 40"], 1, 90, 10, LIST), work_out(BY["Thyronorm 50"], 1, 150, 100, LIST)]


class Session:
    def __init__(self, *replies):
        self.replies, self.sent = list(replies), []

    def post(self, url, json, timeout, headers):
        self.sent.append((url, json, headers))
        status, body = self.replies.pop(0)
        return NS(status_code=status, json=lambda: body)


def client(*replies):
    s = Session(*replies)
    return Sarvam("test-key", s, wait=lambda _: None), s


def chat(text):
    return 200, {"choices": [{"message": {"content": text}}]}


def test_explain_uses_good_text_and_adds_the_doctor_warning_itself():
    c, s = client(chat("Telma 40 costs 270 rupees now. The match costs 37.14 rupees. You save 232.86 rupees."))
    text, by_model = c.explain(LINES)
    assert by_model and "Do not switch it without your doctor" in text and text.endswith(CLOSING)
    assert "Thyronorm" not in str(s.sent[0][1])


@pytest.mark.parametrize("bad", ["Telma 40 saves 999 rupees.", "You save 232.86 rupees.", "", None])
def test_explain_falls_back_when_the_model_is_wrong(bad):
    c, _ = client(chat(bad))
    assert c.explain(LINES) == (plain_summary(LINES), False)


def test_prism_translate_and_speak_requests():
    c, s = client((200, {"answers": {"same": {"noul": 0.97}}}), (200, {"translated_text": "40 है।"}),
                  (200, {"audios": [base64.b64encode(b"wav").decode()]}))
    assert c.same_medicine({}, {}) == 0.97
    assert c.translate("It is 40.", "hi-IN") == "40 है।"
    assert c.speak("40 है।", "hi-IN") == [b"wav"]
    assert [u.split("sarvam.ai")[1] for u, *_ in s.sent] == ["/v2/systemone", "/translate", "/text-to-speech"]


def test_translation_that_changes_a_number_is_refused():
    c, _ = client((200, {"translated_text": "80 है।"}))
    with pytest.raises(RuntimeError):
        c.translate("It is 40.", "hi-IN")


def test_retry_then_error_without_the_key():
    c, s = client((503, {}), (200, {"translated_text": "ok"}))
    assert c.translate("ok", "hi-IN") == "ok" and len(s.sent) == 2
    c, _ = client((403, {}))
    with pytest.raises(RuntimeError) as e:
        c.translate("ok", "hi-IN")
    assert "test-key" not in str(e.value)


def test_no_key(monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    with pytest.raises(RuntimeError):
        Sarvam()


def test_pieces_and_numbers():
    text = "One two. " * 300
    assert all(len(p) <= 900 for p in _pieces(text, 900)) and " ".join(_pieces(text, 900)) == text.strip()
    assert numbers_ok("१२ rupees", "12") and not numbers_ok("13", "12")


def test_reader(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.delenv("GEMINI_READER_MODEL", raising=False)
    out = Prescription(is_prescription_or_bill=True, medicines=[Medicine(
        name_as_written="Telma 40", other_possible_names=[], strength="40 mg", form="tablet",
        how_often="1-0-0", legibility="clear")])

    def answer(text, status="completed"):
        return 200, {"status": status, "steps": [{"type": "thought"}, {"type": "model_output", "content": [{"type": "text", "text": text}]}]}

    s = Session(answer(out.model_dump_json()))
    assert read_prescription(b"x", "image/png", session=s) == out
    url, body, headers = s.sent[0]
    assert url.endswith("/v1beta/interactions") and headers["x-goog-api-key"] == "test-key"
    assert body["store"] is False and body["model"] == "gemini-3.8-flash" and body["input"][0]["data"] == "eA=="
    assert set(Medicine.model_fields) == set(SCHEMA["properties"]["medicines"]["items"]["properties"])
    with pytest.raises(ValueError):
        read_prescription(b"x", "application/pdf", session=s)
    for bad in [answer(""), answer("{}"), answer(out.model_dump_json(), "incomplete"), (403, {})]:
        with pytest.raises((RuntimeError, ValueError)) as e:
            read_prescription(b"x", "image/png", session=Session(bad))
        assert "test-key" not in str(e.value)
    monkeypatch.setenv("GEMINI_API_KEY", " ")
    with pytest.raises(RuntimeError):
        read_prescription(b"x", "image/png", session=s)
