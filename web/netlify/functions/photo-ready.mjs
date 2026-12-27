// Says whether visitors' photos can be read, so the page offers it only then: it takes a Gemini key
// whose project has billing on. See read-photo.mjs.
import { paidTier, photoKey, reply } from "../shared.mjs";

export default async () => reply(200, { ready: Boolean(photoKey()) && paidTier() }, { "Netlify-CDN-Cache-Control": "public, max-age=60" });

export const config = { path: "/api/photo-ready", method: "GET" };
