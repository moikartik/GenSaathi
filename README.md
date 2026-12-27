# GenSaathi

**Your generic medicine companion.** GenSaathi reads a prescription or pharmacy bill, finds the exact Jan Aushadhi equivalent of each medicine and shows what a family could save each month. It then explains the result in simple words and reads it aloud in an Indian language.

It is built for families in India who buy the same medicines every month, especially older parents. It is an entry in the Sarvam Year-End Hackathon 2026.

> **This is not medical advice.** Show the result to your doctor or pharmacist before you change any medicine.

**Try it live:** [gensaathi.netlify.app](https://gensaathi.netlify.app/). Enter your own medicines, or open a made-up sample.

## What the live page does

1. **Pick your medicines** from 48 brands, and copy the dose, the price and the pack size from the strip.
2. **See the saving** a month, next to the exact Jan Aushadhi product, its price and its drug code.
3. **Check and explain:** Sarvam Prism gives a second opinion on each match, Sarvam-105B puts the result in simple words, and Sarvam Mayura translates it into 10 Indian languages.
4. **Read my saving aloud** in the language you picked, with Sarvam's latest TTS model.

Medicines such as thyroxine and warfarin get a red warning to ask the doctor, and never a swap.

## Run the full app

You need Python 3.10 or newer. Sample mode is on by default, so no keys are needed.

```bash
git clone https://github.com/moikartik/GenSaathi.git
cd GenSaathi
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
streamlit run app.py
```

To run the tests:

```bash
pip install -r requirements-dev.txt
python -m pytest
```

To use your own photo, copy `.env.example` to `.env`, add your own Gemini and Sarvam keys and set `SAMPLE_MODE=0`. Both services can charge you. `.env` is ignored by git, so never put a key in the code.

## The live page's code

The page is in `web/site` and is built from this app's own data and rules, so both give the same answer. Every push to `main` that changes the page, the data or the rules updates it, unless a check fails. The server code is in `web/netlify`:

| Address | What it does |
| --- | --- |
| `/api/sarvam?do=explain` | Prism, Sarvam-105B and Mayura, in `explain.mjs` |
| `/api/sarvam?do=read-aloud` | Mayura and the voice, in `read-aloud.mjs`. Bulbul v3 is the backup. |
| `/api/read-photo` | Reads a photo with Google Gemini. The page offers it only when the settings below allow it. |

A visitor can send only listed medicines, numbers and a language, never their own words. Each visitor has a limit a minute, and a finished answer is kept for up to a day so that it isn't paid for twice.

The keys are settings in Netlify and never reach the browser: `SARVAM_API_KEY`, and `GEMINI_API_KEY` for photos. `SARVAM_TTS_MODEL` and `SARVAM_TTS_SPEAKER` choose the voice. After changing a setting, deploy again.

### Photos and Google's terms

[Google's terms](https://ai.google.dev/gemini-api/terms), read on 27 December 2026, treat free and paid use of Gemini differently. On the free tier Google may use what is sent to improve its products, people may review it, and personal or sensitive information must not be sent. Once the key's project has billing on, Google does not use it that way, and keeps a log for a limited time to check for misuse.

A free key must come from a project with no billing account linked. A project on a prepaid billing account with no credit answers 402 and reads nothing, even the test pages.

A real prescription is personal, so there are two steps:

- **`GEMINI_API_KEY` alone:** the server reads only the ten made-up test pages in this repository, and the page does not offer photos.
- **`GEMINI_PAID_TIER` set to `yes` as well:** the page offers photos to visitors. Set it only when billing is on for that key's project.

The terms also limit the service to people aged 18 or over, and rule out using it to give medical advice. Here it only copies what is printed. Plain code does the matching.

To rebuild and check it yourself (the checks need Node):

```bash
python web/build.py
python web/tests/check_same_as_app.py
node --test web/tests/*.test.mjs
```

## How it works

| Step | Who does it | What happens |
| --- | --- | --- |
| Read | Google Gemini | Copies the medicine names, strengths and doses from the photo. It is told never to guess. |
| Confirm | You | Any unclear, unknown or incomplete name becomes a question for you. |
| Match | Plain code | Finds a generic with the same ingredients, strength, form and release type. |
| Safety | Plain code | Medicines such as thyroxine and warfarin always go to the doctor and stay out of the saving. |
| Check | Sarvam Prism | Gives a second opinion on each match. It can block a match but never make one. |
| Explain | Sarvam-105B | Rewrites the result in simple words. If it changes a number or drops a medicine, the app uses its own plain text. The live page checks this line by line. |
| Translate | Sarvam Mayura | Translates into 10 Indian languages. A translation that changes a number is not shown. |
| Speak | Sarvam | Reads the result aloud: Bulbul in the full app, Sarvam's latest TTS model on the live page. |

The saving uses the price you pay, the pack size and the doses a day, over 30 days. It counts the cost of each tablet, not whole strips.

## Where the data comes from

- **Generic prices** in `data/jan_aushadhi.csv` are 23 rows copied from the [official Jan Aushadhi price list](https://janaushadhi.gov.in/product-portfolio/product-mrp-list) on 25 December 2026, with their drug codes. Products listed there at zero are left out, because their price is still under process. Prices can change.
- **Brand ingredients** in `data/brands.csv` cover 48 common brands. Each row has the page it was read from on 27 December 2026: the maker's own document for Pan and Pantocid, and an online pharmacy's page for the rest. Some were saved copies of the page, up to three months old.
- **Release types** are mostly not stated on those pages. SR and XR in a name are taken as prolonged release, pantoprazole tablets as gastro-resistant, and the rest as immediate. Check the strip.
- **Prescriptions and the prices paid** in `data/sample_prescriptions.json` are made up, so the saving shown in sample mode is only an example. No real patient data is in this repository.

## What has and has not been tested

The automated tests cover matching, safety rules, savings, the screens in sample mode, and the Gemini and Sarvam steps with made-up replies. Another check compares the live page with the Python app on about 20,000 made-up cases and 20,000 written names.

**Run live on the page:** Prism, Sarvam-105B, Mayura and the voice, on 26 and 27 December 2026. These were single runs to see that each step works, not a measure of quality.

**Not run live yet:** reading a photo with Gemini, and the Sarvam steps in the full app.

### Photo accuracy

There is no result yet. `accuracy/` has ten made-up printed pages with their right answers: clean print, a bill, look-alike release types, a combination, a tilted dim photo, names the app doesn't know, a missing strength, a smudge, and a note that tries to give the reader orders. Once the site has a Gemini key, this scores them and writes `accuracy/results.md`:

```bash
python accuracy/score.py --site https://gensaathi.netlify.app
```

[The test page](https://gensaathi.netlify.app/test.html) does the reading in a browser instead. Save what it shows and score it with `--readings`.

The number that matters most is a wrong name that the app did not ask about. It should be zero.

## Known limits

- It knows only 48 brands and 23 of the generics on the official list.
- Handwriting is experimental. Printed prescriptions and bills are the target.
- The list of doctor-only medicines is short and not complete.
- It does not check allergies, interactions or whether a medicine is in stock.
- A photo is sent to Google Gemini, and the medicine details to Sarvam. Cover personal details first. The site host keeps a request log for a while.

## Background

An earlier prototype was started on 22 December 2026. This repository is a fresh rebuild from 25 December 2026.
