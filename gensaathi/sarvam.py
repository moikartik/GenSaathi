"""The four Sarvam steps: explain (Sarvam-105B), check (Prism), translate (Mayura), speak (Bulbul).

Request shapes follow docs.sarvam.ai as read on 25 December 2026.
"""
from __future__ import annotations

import base64
import json
import os
import re
import time

import requests

from .savings import Line, totals

BASE = "https://api.sarvam.ai"
LANGUAGES = {"English": "en-IN", "Hindi": "hi-IN", "Bengali": "bn-IN", "Gujarati": "gu-IN", "Kannada": "kn-IN",
             "Malayalam": "ml-IN", "Marathi": "mr-IN", "Odia": "od-IN", "Punjabi": "pa-IN", "Tamil": "ta-IN",
             "Telugu": "te-IN"}
CLOSING = "Please show this to your doctor or pharmacist before you change any medicine."


def rupees(x: float) -> str:
    return f"{x:.2f}".rstrip("0").rstrip(".")


def plain_summary(lines: list[Line]) -> str:
    """The same facts without a model. Used in sample mode and whenever a model reply fails its check."""
    out = []
    for x in lines:
        if x.status == "saving":
            out.append(f"{x.brand}: the Jan Aushadhi match is {x.generic.label}. "
                       f"It costs {rupees(x.later)} rupees a month instead of {rupees(x.now)}.")
        else:
            out.append(f"{x.brand}: {x.note}")
    t = totals(lines)
    if t["counted"]:
        out.append(f"You could save {rupees(t['saving'])} rupees a month.")
    return " ".join([*out, CLOSING])


def numbers_ok(text: str, facts: str) -> bool:
    """True when every number in the text is also in the facts."""
    def nums(s):
        return {float(n) for n in re.findall(r"\d+(?:\.\d+)?", s.replace(",", ""))}
    return nums(text) <= nums(facts)


class Sarvam:
    def __init__(self, key: str | None = None, session=None, wait=time.sleep):
        self.key = key or os.getenv("SARVAM_API_KEY", "")
        if not self.key:
            raise RuntimeError("Add SARVAM_API_KEY to your .env file.")
        self.session, self.wait = session or requests.Session(), wait

    def _post(self, path: str, body: dict) -> dict:
        for attempt in range(3):
            r = self.session.post(BASE + path, json=body, timeout=65,
                                  headers={"api-subscription-key": self.key})
            if r.status_code not in (429, 502, 503) or attempt == 2:
                break
            self.wait(2 ** attempt)
        if r.status_code != 200:
            raise RuntimeError(f"Sarvam answered {r.status_code} for {path}.")
        return r.json()

    def same_medicine(self, brand: dict, generic: dict) -> float:
        """Prism's probability that both entries are the same medicine. It can block a match, never make one."""
        out = self._post("/v2/systemone", {
            "model": "sarvam-prism",
            "state": {"brand": brand, "generic": generic},
            "questions": {"same": {
                "type": "noul",
                "instructions": "Do both entries have the same active ingredients, strength, form and release type?",
                "criteria": {"true": "All four are the same", "false": "Any one of the four differs or is unclear"},
            }},
        })
        return float(out["answers"]["same"]["noul"])

    def explain(self, lines: list[Line]) -> tuple[str, bool]:
        """Returns the text and whether the model wrote it.

        Doctor-only medicines never go through the model. Their warning is added word for word.
        """
        doctor = [x for x in lines if x.status == "doctor"]
        rest = [x for x in lines if x.status != "doctor"]
        if not rest:
            return plain_summary(lines), False
        facts = plain_summary(rest).removesuffix(CLOSING).strip()
        out = self._post("/v2/chat/completions", {
            "model": os.getenv("SARVAM_CHAT_MODEL") or "sarvam-105b",
            "reasoning_effort": "low",
            "max_tokens": 2048,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content":
                    "Rewrite the facts for an older person in short, simple English sentences. Use only these facts. "
                    "Keep every medicine name and number. Add no medical advice. Use under 120 words."},
                {"role": "user", "content": facts},
            ],
        })
        text = (out["choices"][0]["message"].get("content") or "").strip()
        keeps_names = all(x.brand.casefold() in text.casefold() for x in rest)
        if not text or not keeps_names or not numbers_ok(text, facts):
            return plain_summary(lines), False
        return " ".join([text, *(f"{x.brand}: {x.note}" for x in doctor), CLOSING]), True

    def translate(self, text: str, language_code: str) -> str:
        if language_code == "en-IN":
            return text
        done = []
        for piece in _pieces(text, 900):  # Mayura takes up to 1,000 characters
            done.append(self._post("/translate", {
                "input": piece, "source_language_code": "en-IN", "target_language_code": language_code,
                "model": os.getenv("SARVAM_TRANSLATE_MODEL") or "mayura:v1", "mode": "modern-colloquial",
                "numerals_format": "international",
            })["translated_text"])
        out = " ".join(done)
        if not numbers_ok(out, text):
            raise RuntimeError("The translation changed a number, so it is not shown. Try English.")
        return out

    def speak(self, text: str, language_code: str) -> list[bytes]:
        """WAV clips, in order. Bulbul takes up to 2,500 characters at a time."""
        return [base64.b64decode(self._post("/text-to-speech", {
            "text": piece, "language_code": language_code, "model": os.getenv("SARVAM_TTS_MODEL") or "bulbul:v3",
            "speaker": os.getenv("SARVAM_TTS_SPEAKER") or "shubh", "pace": 0.9, "output_audio_codec": "wav",
        })["audios"][0]) for piece in _pieces(text, 2400)]


def _pieces(text: str, limit: int) -> list[str]:
    out, now = [], ""
    for s in re.split(r"(?<=[.!?।])\s+", text.strip()):
        while len(s) > limit:
            out, now, s = out + ([now] if now else []), "", s
            out.append(s[:limit]); s = s[limit:]
        if now and len(now) + 1 + len(s) > limit:
            out.append(now); now = s
        else:
            now = f"{now} {s}".strip()
    return out + ([now] if now else [])


def describe(product) -> dict:
    return {"ingredients": sorted(f"{n} {mcg / 1000:g} mg" for n, mcg in product.ingredients),
            "form": product.form, "release": product.release}
