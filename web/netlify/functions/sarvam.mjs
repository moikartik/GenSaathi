// The one address for both Sarvam buttons: ?do=explain and ?do=read-aloud.
//
// They share it so that they share one limit. Netlify's free plan keeps two limits for each site, and
// a third would be dropped without failing the deploy.
import explain from "../explain.mjs";
import readAloud from "../read-aloud.mjs";
import { problem } from "../shared.mjs";

const jobs = { explain, "read-aloud": readAloud };

export default async (request) => {
  const wanted = new URL(request.url).searchParams.get("do");
  return Object.hasOwn(jobs, wanted) ? jobs[wanted](request) : problem(400, "not_valid");
};

export const config = {
  path: "/api/sarvam",
  method: "GET",
  rateLimit: { windowLimit: 8, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
