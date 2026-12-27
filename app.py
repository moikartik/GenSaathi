"""Run with: streamlit run app.py"""
import json
from types import SimpleNamespace

import streamlit as st

from gensaathi.config import APP_NAME, DATA, TAGLINE, sample_mode_default
from gensaathi.matching import load_brands, load_catalogue, resolve, suggestions
from gensaathi.reader import read_prescription
from gensaathi.sarvam import LANGUAGES, Sarvam, describe, plain_summary, rupees
from gensaathi.savings import Line, doses_per_day, totals, work_out

NOT_LISTED = "Not in this list"
PRISM_MINIMUM = 0.9

st.set_page_config(page_title=APP_NAME, page_icon="💊", layout="centered")


@st.cache_data
def load():
    return (load_brands(DATA / "brands.csv"), load_catalogue(DATA / "jan_aushadhi.csv"),
            json.loads((DATA / "sample_prescriptions.json").read_text(encoding="utf-8")))


brands, catalogue, samples = load()
by_label = {b.label: b for b in brands}

st.title(APP_NAME)
st.markdown(f"**{TAGLINE}**")
st.write("See what your monthly medicines would cost as Jan Aushadhi generics.")

with st.sidebar:
    sample = st.toggle("Sample mode", value=sample_mode_default(),
                       help="Uses made-up prescriptions and calls no outside service.")
    language = st.selectbox("Language", list(LANGUAGES), index=0, disabled=sample,
                            help="Other languages need the live Sarvam steps.")
    st.caption("This is not medical advice. Ask your doctor or pharmacist before you change any medicine.")

st.caption("Generic prices are from the Jan Aushadhi price list, read on 25 December 2026. They can change.")

if sample:
    st.warning("This prescription and the prices paid for the brands are made up.")
    title = st.selectbox("Made-up prescription", [s["title"] for s in samples])
    rows = [SimpleNamespace(**{"other_possible_names": [], **m})
            for m in next(s for s in samples if s["title"] == title)["medicines"]]
    page_key = title
else:
    st.info("Your photo goes to Google Gemini to be read. Cover the name, address and phone number first. "
            "With a free Gemini key, use only made-up pages, because Google may use and review them.")
    photo = st.file_uploader("Photo of a printed prescription or bill", type=["jpg", "jpeg", "png", "webp"])
    if photo is None:
        st.stop()
    page_key = photo.file_id
    if st.session_state.get("read_key") != page_key:
        if not st.button("Read this photo", type="primary"):
            st.stop()
        try:
            with st.spinner("Reading the photo"):
                st.session_state["reading"] = read_prescription(photo.getvalue(), photo.type)
        except Exception as e:
            st.error(f"The photo could not be read. {type(e).__name__}")
            st.stop()
        st.session_state["read_key"] = page_key
    reading = st.session_state["reading"]
    if not reading.is_prescription_or_bill or not reading.medicines:
        st.error("No medicines were found. Try a clearer photo of a prescription or bill.")
        st.stop()
    rows = reading.medicines

st.subheader("1. Check each medicine")
chosen, waiting = [], 0
for i, m in enumerate(rows):
    key = f"{page_key}-{i}"
    found = resolve(m.name_as_written, m.strength, brands)
    if found and m.form and m.form.casefold().rstrip("s") != found.form:
        found = None
    unclear = found is None or m.legibility != "clear" or bool(m.other_possible_names)
    with st.container(border=True):
        st.markdown(f"**{m.name_as_written or 'Name not readable'}**")
        if unclear:
            near = suggestions(m.name_as_written, brands)
            st.write("This one is unclear. Look at the strip and pick the exact name."
                     + (f" Is it {' or '.join(near)}?" if near else ""))
            pick = st.selectbox("Name on the strip", [NOT_LISTED, *by_label], index=None,
                                placeholder="Pick the name", key=f"{key}-name")
            if pick is None:
                waiting += 1
                continue
            if pick == NOT_LISTED:
                st.write("No saving is shown for this medicine.")
                continue
            product = by_label[pick]
        else:
            product = found
        a, b, c = st.columns(3)
        price = getattr(m, "paid", None)
        per_day = a.number_input("Tablets a day", 0.0, 12.0, doses_per_day(m.how_often), 0.5, key=f"{key}-dose")
        paid = b.number_input("Price you pay (₹)", 0.0, 100000.0, float(price) if price else None,
                              format="%.2f", key=f"{key}-paid")
        size = c.number_input("Tablets in the pack", 1, 1000, getattr(m, "pack_size", None), key=f"{key}-size")
        if not (per_day and paid and size):
            waiting += 1
            st.write("Fill in all three boxes to see the saving.")
            continue
        chosen.append((product, per_day, paid, size))

if waiting:
    st.info(f"{waiting} still to check. The saving shows once every medicine is checked.")
    st.stop()

blocked = st.session_state.setdefault("blocked", {}).setdefault(page_key, set())
lines = [Line(p.label, "no_match", "The second check was not sure of this match. Ask your pharmacist.")
         if p.label in blocked else work_out(p, d, paid, size, catalogue) for p, d, paid, size in chosen]

st.subheader("2. Your monthly saving")
t = totals(lines)
if t["counted"]:
    a, b, c = st.columns(3)
    a.metric("You pay now", f"₹{rupees(t['now'])}")
    b.metric("As generics", f"₹{rupees(t['later'])}")
    c.metric("You could save", f"₹{rupees(t['saving'])}")
for x in lines:
    with st.container(border=True):
        if x.status == "saving":
            st.markdown(f"**{x.brand}** → {x.generic.label}")
            st.write(f"₹{rupees(x.now)} now, ₹{rupees(x.later)} as a generic. {x.note}")
            st.caption(f"Drug code {x.generic.drug_code}. Price from {x.generic.source}, {x.generic.as_of}.")
        else:
            st.markdown(f"**{x.brand}**")
            (st.error if x.status == "doctor" else st.write)(x.note)

st.subheader("3. In simple words")
if sample:
    st.write(plain_summary(lines))
    st.caption("Turn off sample mode to have Sarvam explain, check, translate and speak this.")
elif lines and (st.button("Explain and read aloud", type="primary")
                or st.session_state.pop("rechecked", False)):
    try:
        client = Sarvam()
        with st.spinner("Checking the matches"):
            products = {p.label: p for p, *_ in chosen}
            unsure = {x.brand for x in lines if x.status == "saving" and client.same_medicine(
                describe(products[x.brand]), describe(x.generic)) < PRISM_MINIMUM}
        if unsure:
            blocked |= unsure
            st.session_state["rechecked"] = True
            st.rerun()
        with st.spinner("Writing it in simple words"):
            text, _ = client.explain(lines)
            text = client.translate(text, LANGUAGES[language])
        st.write(text)
        with st.spinner("Making the audio"):
            for clip in client.speak(text, LANGUAGES[language]):
                st.audio(clip, format="audio/wav")
    except Exception as e:
        st.error(f"Sarvam could not finish this step. {e}")
