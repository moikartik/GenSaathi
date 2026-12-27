// Says whether photo reading is set up, so the page offers it only when it can work.
import { reply } from "../shared.mjs";

export default async () => reply(200, { ready: Boolean((Netlify.env.get("OPENAI_API_KEY") ?? "").trim()) },
  { "Netlify-CDN-Cache-Control": "public, max-age=60" });

export const config = { path: "/api/photo-ready", method: "GET" };
