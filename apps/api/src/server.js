import { pool } from "./db.js";
import { createApp } from "./app.js";
import { syncAll } from "./onedrive.js";
import { pollOrcidBatch } from "./orcid-poller.js";
const app = await createApp(pool, {
  origin: process.env.APP_ORIGIN,
  production: process.env.NODE_ENV === "production",
  allowRegistration: process.env.UB_ALLOW_REGISTRATION === "1",
});
// Automatic OneDrive sync for connected teachers (needs MS_CLIENT_ID and UB_SECRET_KEY).
const syncMinutes = Number(process.env.UB_ONEDRIVE_SYNC_MINUTES || 15);
if (app.locals.onedrive.clientId && app.locals.onedrive.secretKey && syncMinutes > 0)
  setInterval(() => syncAll(pool, app.locals.onedrive).catch(() => {}), syncMinutes * 60000).unref();
const server = app.listen(Number(process.env.PORT || 3001), "127.0.0.1", () =>
  console.log(
    "UniBridgeAI API listening on http://127.0.0.1:" +
      (process.env.PORT || 3001),
  ),
);
let orcidPollRunning = false;
async function checkPublicOrcidUpdates() {
  if (orcidPollRunning) return;
  orcidPollRunning = true;
  try {
    await pollOrcidBatch(pool, { limit: 20, pauseMs: 250 });
  } catch (error) {
    console.error("ORCID update check failed:", error.message);
  } finally {
    orcidPollRunning = false;
  }
}
// Only public ORCID works, and only for teachers with a saved opt-in grant.
// Scan for due owners every five minutes. Each owner's next_check_at is six
// hours out, while short scans prevent accounts beyond one batch waiting days.
// Work is bounded per run and does not delay HTTP startup or add any records.
setImmediate(checkPublicOrcidUpdates);
setInterval(checkPublicOrcidUpdates, 5 * 60 * 1000).unref();
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    // Close long-lived SSE connections so systemd restarts do not stall.
    server.closeAllConnections?.();
  });
