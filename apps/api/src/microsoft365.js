import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { newToken, tokenHash } from "./security.js";
import { encrypt, decrypt } from "./onedrive.js";

// Outlook mail and Teams chats through the same Microsoft app as OneDrive.
// The connection is separate and asks only for the services the user chose,
// so an existing OneDrive connection is not affected.
const SERVICE_SCOPES = { mail: "Mail.Read", chat: "Chat.Read" };
const servicesSchema = z.array(z.enum(["mail", "chat"])).min(1).max(2);

export function scopesFor(services) {
  return ["offline_access", "User.Read", ...services.map((s) => SERVICE_SCOPES[s])].join(" ");
}

const configured = (cfg) => Boolean(cfg.clientId && cfg.secretKey && cfg.redirectUri);
const pkce = (verifier) => createHash("sha256").update(verifier).digest("base64url");

async function tokenRequest(cfg, params) {
  const body = new URLSearchParams({ client_id: cfg.clientId, ...params });
  if (cfg.clientSecret) body.set("client_secret", cfg.clientSecret);
  const response = await cfg.fetch(
    `${cfg.authority}/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/token`,
    { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token)
    throw new Error(
      data.error === "invalid_grant"
        ? "Microsoft sign-in expired. Connect Outlook and Teams again."
        : "Microsoft did not accept the sign-in",
    );
  return data;
}

async function graphGet(cfg, accessToken, path) {
  const response = await cfg.fetch(cfg.graph + path, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error(`Microsoft Graph returned HTTP ${response.status}`);
  return response.json();
}

// Returns a fresh access token for the user's connection, or null if none exists.
async function accessFor(pool, cfg, userId) {
  const { rows } = await pool.query(
    "SELECT refresh_token_enc, services FROM m365_connections WHERE user_id=$1",
    [userId],
  );
  if (!rows[0]) return null;
  const t = await tokenRequest(cfg, {
    grant_type: "refresh_token",
    refresh_token: decrypt(cfg, rows[0].refresh_token_enc),
    scope: scopesFor(rows[0].services),
  }).catch(async (error) => {
    await pool.query("UPDATE m365_connections SET last_error=$2 WHERE user_id=$1", [userId, error.message]);
    throw error;
  });
  if (t.refresh_token)
    await pool.query("UPDATE m365_connections SET refresh_token_enc=$2, last_error='' WHERE user_id=$1", [
      userId,
      encrypt(cfg, t.refresh_token),
    ]);
  return { token: t.access_token, services: rows[0].services };
}

// Public: Microsoft redirects the browser here. The session cookie is not sent on
// this cross-site redirect, so the user is identified by the single-use OAuth state.
export function m365CallbackRouter(pool, cfg) {
  const router = Router();
  router.get("/", async (req, res) => {
    const done = (status) => res.redirect(302, `/?m365=${status}`);
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (req.query.error) return done("denied");
    if (!state || !code) return done("error");
    const { rows } = await pool.query(
      "DELETE FROM m365_auth_states WHERE state_hash=$1 AND expires_at>now() RETURNING user_id, code_verifier, services",
      [tokenHash(state)],
    );
    if (!rows[0]) return done("error");
    const { user_id, code_verifier, services } = rows[0];
    try {
      const t = await tokenRequest(cfg, {
        grant_type: "authorization_code",
        code,
        redirect_uri: cfg.redirectUri,
        code_verifier,
        scope: scopesFor(services),
      });
      if (!t.refresh_token) return done("error");
      const me = await graphGet(cfg, t.access_token, "/me?$select=displayName,userPrincipalName");
      await pool.query(
        `INSERT INTO m365_connections(user_id,account_name,refresh_token_enc,services) VALUES($1,$2,$3,$4)
         ON CONFLICT(user_id) DO UPDATE SET account_name=EXCLUDED.account_name,
           refresh_token_enc=EXCLUDED.refresh_token_enc, services=EXCLUDED.services, last_error=''`,
        [user_id, me.userPrincipalName || me.displayName || "", encrypt(cfg, t.refresh_token), services],
      );
      done("connected");
    } catch {
      done("error");
    }
  });
  return router;
}

export function m365Router(pool, cfg) {
  const router = Router();

  router.get("/status", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT account_name, services, last_error FROM m365_connections WHERE user_id=$1",
      [req.user.id],
    );
    res.json({ configured: configured(cfg), connected: Boolean(rows[0]), connection: rows[0] || null });
  });

  router.post("/connect", async (req, res) => {
    if (!configured(cfg))
      return res.status(503).json({ error: "Microsoft 365 is not configured on this server." });
    const services = servicesSchema.parse(req.body?.services ?? ["mail", "chat"]);
    const state = newToken();
    const verifier = randomBytes(32).toString("base64url");
    await pool.query("DELETE FROM m365_auth_states WHERE user_id=$1 OR expires_at<now()", [req.user.id]);
    await pool.query(
      "INSERT INTO m365_auth_states(state_hash,user_id,code_verifier,services,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",
      [tokenHash(state), req.user.id, verifier, services],
    );
    const url = new URL(`${cfg.authority}/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/authorize`);
    url.search = new URLSearchParams({
      client_id: cfg.clientId,
      response_type: "code",
      redirect_uri: cfg.redirectUri,
      response_mode: "query",
      scope: scopesFor(services),
      state,
      code_challenge: pkce(verifier),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    res.json({ url: url.toString() });
  });

  router.get("/mail", async (req, res) => {
    const access = await accessFor(pool, cfg, req.user.id);
    if (!access) return res.status(404).json({ error: "Microsoft 365 is not connected." });
    if (!access.services.includes("mail"))
      return res.status(403).json({ error: "Outlook access was not granted." });
    const data = await graphGet(
      cfg,
      access.token,
      "/me/messages?$top=10&$select=subject,from,receivedDateTime,isRead&$orderby=receivedDateTime desc",
    );
    res.json({
      messages: data.value.map((m) => ({
        subject: m.subject || "",
        from: m.from?.emailAddress?.name || m.from?.emailAddress?.address || "",
        received: m.receivedDateTime,
        isRead: Boolean(m.isRead),
      })),
    });
  });

  router.delete("/", async (req, res) => {
    await pool.query("DELETE FROM m365_connections WHERE user_id=$1", [req.user.id]);
    res.status(204).end();
  });

  return router;
}
