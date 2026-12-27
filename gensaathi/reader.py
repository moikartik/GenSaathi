"""Reads a prescription photo with an OpenAI model. It transcribes and never identifies.

The matching code decides whether a name is known, and the user confirms anything unclear.
"""
from __future__ import annotations

import base64
import os
from typing import Literal, Optional

from pydantic import BaseModel

from .reader_rules import ASK, DEFAULT_MODEL, IMAGE_TYPES, INSTRUCTIONS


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


def read_prescription(image: bytes, mime: str, client=None, model: Optional[str] = None) -> Prescription:
    if mime not in IMAGE_TYPES:
        raise ValueError("Use a JPG, PNG or WebP photo.")
    if client is None:
        from openai import OpenAI
        client = OpenAI()  # reads OPENAI_API_KEY
    url = f"data:{mime};base64,{base64.b64encode(image).decode()}"
    response = client.responses.parse(
        model=model or os.getenv("OPENAI_READER_MODEL") or DEFAULT_MODEL,
        instructions=INSTRUCTIONS,
        input=[{"role": "user", "content": [
            {"type": "input_text", "text": ASK},
            {"type": "input_image", "image_url": url, "detail": "high"},
        ]}],
        text_format=Prescription,
        store=False,
    )
    if response.output_parsed is None:
        raise RuntimeError("The photo gave no usable reading. Try a clearer one.")
    return response.output_parsed
