// Sends each made-up test page to the photo reader and shows what came back, for accuracy/score.py.
const PAGES = 10, GAP = 25_000;  // the site allows three photos a minute
const PLAIN = {
  no_photo_key: "the site has no Gemini key yet. A key saved in Netlify counts from the next deploy",
  photo_no_credit: "Google wants credit on this key. Its project is on a prepaid billing account with none left",
  photo_key_refused: "Google refused the site's Gemini key",
  busy: "too many photos were sent in a short time, here or at Google. Try again later",
};
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

$("run").addEventListener("click", async () => {
  $("run").disabled = true;
  $("readings").textContent = "";
  const readings = {};
  for (let i = 1, tries = 0; i <= PAGES; i++) {
    if (i > 1 || tries) await wait(GAP);
    $("progress").textContent = `Reading page ${i} of ${PAGES}…`;
    const photo = await (await fetch(`test-pages/${i}.png`)).blob();
    const r = await fetch("/api/read-photo", { method: "POST", headers: { "Content-Type": "image/png" }, body: photo }).catch(() => null);
    const out = r ? await r.json().catch(() => ({ problem: r.status === 429 ? "busy" : "failed" })) : { problem: "failed" };
    if (out.problem === "busy" && tries++ < 3) {  // nothing was read, so the same page is sent again
      i--;
      continue;
    }
    tries = 0;
    if (out.problem && out.problem !== "nothing_found") {
      $("progress").textContent = `Stopped at page ${i}: ${PLAIN[out.problem] ?? out.problem}${out.why ? ` (${out.why})` : ""}.`;
      $("run").disabled = false;
      return;
    }
    readings[i] = out.medicines ?? [];
    $("readings").textContent = JSON.stringify(readings);
  }
  $("progress").textContent = `Finished all ${PAGES} pages.`;
  $("run").disabled = false;
});
