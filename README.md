# GenSaathi

**Your generic medicine companion.** GenSaathi reads a prescription or pharmacy bill, finds the exact Jan Aushadhi equivalent of each medicine and shows what a family could save each month. It then explains the result in simple words and reads it aloud in an Indian language.

It is built for families in India who buy the same medicines every month, especially older parents. It is an entry in the Sarvam Year-End Hackathon 2026.

> **This is not medical advice.** Show the result to your doctor or pharmacist before you change any medicine.

**Try it live in sample mode:** [gensaathi.netlify.app](https://gensaathi.netlify.app/)

## Try it in two minutes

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

To use your own photo, copy `.env.example` to `.env`, add your own OpenAI and Sarvam keys and set `SAMPLE_MODE=0`. Both services can charge you. `.env` is ignored by git, so never put a key in the code.

The live page is a small browser version of sample mode, in `web/`. Its **Read my saving aloud** button uses a small server function, `web/netlify/functions/read-aloud.mjs`, that has Sarvam Mayura translate the saving and Sarvam's latest TTS model speak it, with Bulbul v3 as the backup. The key is kept in Netlify as `SARVAM_API_KEY` and never reaches the browser. `SARVAM_TTS_MODEL` and `SARVAM_TTS_SPEAKER`, set in Netlify too, choose the model and voice. The function writes the sentence itself and accepts only listed medicines, numbers and a language. The page is built from this app's own data and rules, and every push to `main` that changes the page, the data or the rules updates it. To rebuild and check it yourself (the check needs Node):

```bash
python web/build.py
python web/tests/check_same_as_app.py
node --test web/tests/*.test.mjs
```

## How it works

| Step | Who does it | What happens |
| --- | --- | --- |
| Read | OpenAI | Copies the medicine names, strengths and doses from the photo. It is told never to guess. |
| Confirm | You | Any unclear, unknown or incomplete name becomes a question for you. |
| Match | Plain code | Finds a generic with the same ingredients, strength, form and release type. |
| Safety | Plain code | Medicines such as thyroxine and warfarin always go to the doctor and stay out of the saving. |
| Check | Sarvam Prism | Gives a second opinion on each match. It can block a match but never make one. |
| Explain | Sarvam-105B | Rewrites the result in simple words. If it changes a number or drops a medicine, the app uses its own plain text. |
| Translate | Sarvam Mayura | Translates into 10 Indian languages. A translation that changes a number is not shown. |
| Speak | Sarvam Bulbul | Reads the result aloud. |

The saving uses the price you pay, the pack size and the doses a day, over 30 days. It counts the cost of each tablet, not whole strips.

## Where the data comes from

- **Generic prices** in `data/jan_aushadhi.csv` are 23 rows copied from the [official Jan Aushadhi price list](https://janaushadhi.gov.in/product-portfolio/product-mrp-list) on 25 December 2026, with their drug codes. Products listed there at zero are left out, because their price is still under process. Prices can change.
- **Brand ingredients** in `data/brands.csv` were typed in by hand for 20 common brands. Check them against the pack before relying on them.
- **Prescriptions and the prices paid** in `data/sample_prescriptions.json` are made up, so the saving shown in sample mode is only an example. No real patient data is in this repository.

## What has and has not been tested

The automated tests cover matching, safety rules, savings, the screens in sample mode, and the OpenAI and Sarvam steps with made-up replies.

**Run live:** the Hindi translation and the speech on the live page, first on 26 December 2026.

**Not run live yet:** the OpenAI photo reading and the Sarvam steps in the full app. They follow the published API documentation, but no real call has been made from it. No accuracy on real prescriptions is claimed.

## Known limits

- It knows only 20 brands and 23 of the generics on the official list.
- Handwriting is experimental. Printed prescriptions and bills are the target.
- The list of doctor-only medicines is short and not complete.
- It does not check allergies, interactions or whether a medicine is in stock.
- In live mode the photo is sent to OpenAI, and the medicine details to Sarvam. Cover personal details first.

## Background

An earlier prototype was started on 22 December 2026. This repository is a fresh rebuild from 25 December 2026.
