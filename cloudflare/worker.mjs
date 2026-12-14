// Cloudflare Workers entry for Clinic Easy.
// Wraps the OpenNext build (.open-next/worker.js) and adds the daily reminder job as a
// Workers cron trigger (see "triggers" in wrangler.jsonc), replacing the Netlify scheduled function.
//
// Reminders run here ONLY when the Worker has REMINDERS_ON=1 (set by the "Cloudflare standby"
// workflow when it is run with go_live = true). While Netlify is still the live site, the
// standby copy stays quiet so patients never get the same reminder twice.

import openNext from "../.open-next/worker.js";

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";

async function runReminders(env, ctx) {
  const base = String(env.APP_URL || "").replace(/\/$/, "");
  const secret = env.CRON_SECRET;
  if (!base || !secret) {
    console.error("reminders-cron: APP_URL or CRON_SECRET is missing");
    return;
  }
  // Same loop as netlify/functions/reminders-cron.mts: the route works ~8 s per call and
  // answers {"more":true} when time ran out. Each call is safe to repeat.
  // The request goes straight into this Worker (no network hop).
  const started = Date.now();
  for (let i = 0; i < 3; i++) {
    const req = new Request(`${base}/api/cron/reminders`, { headers: { Authorization: `Bearer ${secret}` } });
    const res = await openNext.fetch(req, env, ctx);
    const text = await res.text();
    console.log(`reminders-cron: call ${i + 1}: ${res.status} ${text.slice(0, 500)}`);
    let more = false;
    try {
      more = JSON.parse(text).more === true;
    } catch {}
    if (!res.ok || !more || Date.now() - started > 15_000) break;
  }
}

export default {
  fetch: (request, env, ctx) => openNext.fetch(request, env, ctx),
  async scheduled(_event, env, ctx) {
    if (env.REMINDERS_ON !== "1") {
      console.log("reminders-cron: skipped (REMINDERS_ON is not 1; Netlify still sends reminders)");
      return;
    }
    await runReminders(env, ctx);
  },
};
