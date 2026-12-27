// Reads the monthly saving aloud: Sarvam Mayura translates it, then a Sarvam text-to-speech model speaks it.
//
// SARVAM_TTS_MODEL and SARVAM_TTS_SPEAKER choose the model and voice. Without them, or when Sarvam
// can't use them, Bulbul v3 speaks, and the reply says which one did.
//
// The key stays here on the server, in the SARVAM_API_KEY environment variable. A visitor can only
// send medicine names from the list, numbers and a language. The sentence is always built here, so
// nobody can make it say something else.
import data from "../../site/data.js";
import { rupees, totals } from "../../site/core.js";
import { failure, keepFor, languageFrom, linesFrom, numbersIn, problem, reply, sarvam, sarvamKey, translate } from "../shared.mjs";

const BACKUP = { model: "bulbul:v3", speaker: "shubh" };

export function sentence(saving) {
  return `You could save ${saving} rupees a month. ${data.closing}`;
}

// Netlify stops a function after 60 seconds, so the three waits together stay under that.
async function speak(text, language, key) {
  const say = async (voice, seconds) => (await sarvam("/text-to-speech", {
    text, language_code: language, ...voice, pace: 0.9, output_audio_codec: "wav",
  }, key, seconds)).audios[0];
  const setting = (name) => (Netlify.env.get(name) ?? "").trim();
  const chosen = { model: setting("SARVAM_TTS_MODEL"), speaker: setting("SARVAM_TTS_SPEAKER") };
  if (chosen.model && chosen.speaker) {
    try {
      return { audio: await say(chosen, 38), voice: "latest" };
    } catch (e) {
      if ([402, 403].includes(e.status)) throw e;  // the backup would be refused too
      console.error("read-aloud: chosen voice failed:", e.name, e.status ?? "");
    }
  }
  return { audio: await say(BACKUP, 10), voice: "bulbul-v3", backup: Boolean(chosen.model) };
}

export default async (request) => {
  const params = new URL(request.url).searchParams;
  const language = languageFrom(params), lines = linesFrom(params);
  const t = lines && totals(lines);
  if (!language || !t?.counted) return problem(400, "not_valid");
  const saving = rupees(t.saving), key = sarvamKey();
  if (!key) return problem(503, "no_key");

  try {
    let text = sentence(saving);
    if (language !== "en-IN") {
      text = await translate(text, language, key, 8);
      const said = numbersIn(text);
      if (!said.length || said.some((n) => n !== Number(saving))) return problem(502, "number_changed");
    }
    const { audio, voice, backup } = await speak(text, language, key);
    // Speech from the backup is kept for a minute only, so the chosen voice gets another try.
    return reply(200, { text, language, voice, audio }, keepFor(backup ? 60 : 86400));
  } catch (e) {
    return failure("read-aloud", e);
  }
};

export const config = {
  path: "/api/read-aloud",
  method: "GET",
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
