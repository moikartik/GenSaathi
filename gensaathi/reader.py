"""Reads a prescription photo with Google Gemini. It transcribes and never identifies.

The matching code decides whether a name is known, and the user confirms anything unclear.
"""
from __future__ import annotations

import base64
import os
from typing import Literal, Optional

import requests
from pydantic import BaseModel

from .reader_rules import ASK, DEFAULT_MODEL, IMAGE_TYPES, INSTRUCTIONS, SCHEMA

URL = "https://generativelanguage.googleapis.com/v1beta/interactions"


class Medicine(BaseModel):
    name_as_written: Optional[str]
    other_possible_names: list[str]
    strength: Optional[str]
    form: Optional[str]
    how_often: Optional[str]
    legibility: Literal["clear", "unsure", "unreadable"]


class Prescription(BaseModel):
    is_prescription_or_bill: bool
    medicines: list[Medicine]


def read_prescription(image: bytes, mime: str, session=None, model: Optional[str] = None) -> Prescription:
    if mime not in IMAGE_TYPES:
        raise ValueError("Use a JPG, PNG or WebP photo.")
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        raise RuntimeError("Add GEMINI_API_KEY to your .env file.")
    r = (session or requests).post(URL, headers={"x-goog-api-key": key}, timeout=60, json={
        "model": model or os.getenv("GEMINI_READER_MODEL") or DEFAULT_MODEL,
        "system_instruction": INSTRUCTIONS,
        "input": [{"type": "image", "data": base64.b64encode(image).decode(), "mime_type": mime, "resolution": "high"},
                  {"type": "text", "text": ASK}],
        "response_format": {"type": "text", "mime_type": "application/json", "schema": SCHEMA},
        "generation_config": {"thinking_level": "low", "max_output_tokens": 6000},
        "store": False,  # Google keeps interactions unless told not to
    })
    if r.status_code != 200:
        raise RuntimeError(f"Gemini answered {r.status_code}.")
    out = r.json()
    said = "".join(c.get("text", "") for step in out.get("steps", []) if step.get("type") == "model_output"
                   for c in step.get("content", []) if c.get("type") == "text")
    if out.get("status") != "completed" or not said:
        raise RuntimeError("The photo gave no usable reading. Try a clearer one.")
    return Prescription.model_validate_json(said)
