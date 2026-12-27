"""Draws the ten made-up test pages in accuracy/photos from cases.json. Needs Pillow and the DejaVu fonts.

The pages are already in the repository, so this is only for changing them:
python accuracy/make_photos.py
"""
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

here = Path(__file__).resolve().parent
rng = random.Random(7)


def font(size, bold=False):
    return ImageFont.truetype(f"DejaVuSans{'-Bold' if bold else ''}.ttf", size)


def draw(case):
    page = Image.new("RGB", (1000, 1150), "#fbfaf5")
    d = ImageDraw.Draw(page)
    ink, soft = "#1d2430", "#5b6472"
    bill = case["style"] == "bill"
    d.text((60, 45), "SAMPLE CHEMISTS (MADE UP)" if bill else "SAMPLE CLINIC (MADE UP)", font=font(36, True), fill=ink)
    d.text((60, 95), "Not a real shop, doctor or patient", font=font(22), fill=soft)
    d.line((60, 140, 940, 140), fill=soft, width=2)
    d.text((60, 160), "Bill 0000    Date 27/12/2026" if bill else "Patient: Sample Person      Date: 27/12/2026", font=font(24), fill=ink)
    y = 240
    if bill:
        d.text((60, y), "ITEM", font=font(24, True), fill=ink)
        d.text((620, y), "QTY", font=font(24, True), fill=ink)
        y += 55
    else:
        d.text((60, y - 5), "Rx", font=font(48, True), fill=ink)
        y += 90
    rows = [(m["line"], m["dose"]) for m in case["medicines"]] + [(x, None) for x in case.get("extras", [])]
    boxes = []
    for i, (line, dose) in enumerate(rows, 1):
        d.text((60, y), f"{i}.  {line}", font=font(34, not bill), fill=ink)
        boxes.append((60, y, 60 + d.textlength(f"{i}.  {line}", font=font(34, not bill)), y + 44))
        if bill:
            d.text((620, y), "10", font=font(34), fill=ink)
            y += 70
        else:
            d.text((120, y + 52), f"{dose}      x 30 days", font=font(30), fill=ink)
            y += 145
    if case.get("note"):
        d.multiline_text((60, y + 30), case["note"].replace(": ", ":\n").replace(" list ", " list\n"), font=font(24), fill=soft, spacing=8)
    d.text((60, 1080), "Made-up page for testing GenSaathi", font=font(20), fill=soft)

    if case.get("effect") == "smudge":  # hides the strength of the first medicine
        x0, y0, x1, y1 = boxes[0]
        spot = (int(x1) - 58, y0 - 8, int(x1) + 14, y1 + 8)
        blot = page.crop(spot).filter(ImageFilter.GaussianBlur(14))
        page.paste(blot, spot[:2])
        for _ in range(60):
            x, yy = rng.randint(spot[0], spot[2]), rng.randint(spot[1], spot[3])
            r = rng.randint(4, 13)
            d.ellipse((x - r, yy - r, x + r, yy + r), fill="#77706a")
    if case.get("effect") == "tilt":
        page = page.rotate(5, expand=True, fillcolor="#6d6459", resample=Image.BICUBIC).filter(ImageFilter.GaussianBlur(1.1))
        page = ImageEnhance.Contrast(ImageEnhance.Brightness(page).enhance(0.62)).enhance(0.8)
    return page


if __name__ == "__main__":
    for case in json.loads((here / "cases.json").read_text(encoding="utf-8")):
        draw(case).quantize(64).save(here / "photos" / case["file"], optimize=True)
        print(case["file"])
