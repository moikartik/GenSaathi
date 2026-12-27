"""Scores photo reading on the ten made-up pages, through the live page's own server.

python accuracy/score.py --site https://gensaathi.netlify.app

or, with what https://gensaathi.netlify.app/test.html showed saved in a file:

python accuracy/score.py --readings readings.json

It needs the site to have a Gemini key. A free one is enough, because these pages are made up. The site allows
three photos a minute, so a run takes about four minutes. Nothing here is a real prescription, so the
result says how the reader does on clear print, not on real papers.
"""
import argparse
import json
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import date
from pathlib import Path

here = Path(__file__).resolve().parent
KINDS = {"right": "Right name", "asked": "Asked when it could have known", "question": "Rightly asked",
         "wrong": "WRONG name, not asked", "missed": "Medicine missed", "extra": "Something extra read"}


def compare(case, read):
    """What happened to each printed medicine. `read` is what the site sent back, in any order."""
    left, out = list(read), []

    def take(test):
        hit = next((r for r in left if test(r)), None)
        if hit:
            left.remove(hit)
        return hit

    def written(m):  # the first word of the name, which is enough to tell the medicines on one page apart from others
        return m["line"].replace("Tab. ", "").split()[0].casefold()

    first = [(m, take(lambda r: m["expect"] and r["match"] == m["expect"])) for m in case["medicines"]]
    for m, hit in first:
        kind = "right" if hit else None
        if not hit:
            hit = take(lambda r: written(m) in r["name"].casefold())
            kind = "missed" if not hit else "wrong" if hit["match"] else "asked" if m["expect"] else "question"
        dose = None if m["per_day"] is None or not hit else hit["perDay"] == m["per_day"]
        out.append({"line": m["line"], "kind": kind, "dose": dose, "read": hit and (hit["match"] or f"asked about {hit['name']!r}")})
    # Shop items are not medicines the app matches, so an unmatched one is not counted against it.
    out += [{"line": "", "kind": "wrong" if r["match"] else "extra", "dose": None, "read": r["match"] or r["name"]} for r in left]
    return out


def table(rows, day, model="the site's default model"):
    """The result in Markdown, with every page listed so that a miss can be looked up."""
    count = Counter(x["kind"] for _, found in rows for x in found)
    doses = [x["dose"] for _, found in rows for x in found if x["dose"] is not None]
    out = [f"Run on {day} with {model}, on {len(rows)} made-up printed pages.", "", "| Result | Medicines |", "| --- | --- |"]
    out += [f"| {name} | {count[kind]} |" for kind, name in KINDS.items()]
    out += [f"| Dose read right | {sum(doses)} of {len(doses)} |", "", "| Page | Printed | Read as | Result |", "| --- | --- | --- | --- |"]
    out += [f"| {case['about']} | {x['line'] or '(not a listed medicine)'} | {x['read'] or 'nothing'} | {KINDS[x['kind']]} |"
            for case, found in rows for x in found]
    return "\n".join(out) + "\n"


def send(site, photo):
    request = urllib.request.Request(f"{site.rstrip('/')}/api/read-photo", data=photo, method="POST",
                                     headers={"Content-Type": "image/png", "User-Agent": "gensaathi-accuracy"})
    try:
        with urllib.request.urlopen(request, timeout=65) as r:
            return json.load(r)["medicines"]
    except urllib.error.HTTPError as e:
        try:
            said = json.load(e).get("problem", "")
        except ValueError:
            said = ""
        if said == "nothing_found":
            return []
        raise SystemExit(f"The site answered {e.code} {said}. Nothing was scored.")


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    which = args.add_mutually_exclusive_group(required=True)
    which.add_argument("--site")
    which.add_argument("--readings", type=Path)
    args.add_argument("--wait", type=float, default=25, help="seconds between photos")
    args = args.parse_args()
    rows, saved = [], json.loads(args.readings.read_text(encoding="utf-8")) if args.readings else None
    for i, case in enumerate(json.loads((here / "cases.json").read_text(encoding="utf-8"))):
        if i and args.site:
            time.sleep(args.wait)
        found = compare(case, saved[str(i + 1)] if saved else send(args.site, (here / "photos" / case["file"]).read_bytes()))
        rows.append((case, found))
        print(case["file"], *[f"{x['line'] or x['read']}: {KINDS[x['kind']]}" for x in found], sep="\n  ")
    (here / "results.md").write_text(table(rows, date.today().isoformat()), encoding="utf-8")
    print("\nWrote accuracy/results.md")
