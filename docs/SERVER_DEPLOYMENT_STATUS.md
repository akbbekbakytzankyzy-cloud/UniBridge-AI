# UniBridgeAI server migration and current status

Last checked: 3 December 2026. This document records the active VPS, the retired test VPS, and the checks performed during migration and the latest site update. It contains no passwords, private keys, or API tokens.

## Current server: ON1X Cloud

| Property | Current value |
| --- | --- |
| Provider / VM | ON1X Cloud, `vm-unibridgeai.on1x.cloud` |
| Public IPv4 / site | `201.24.201.50` / <https://201.24.201.50/> |
| Operating system | Ubuntu 24.04.4 LTS |
| Resources | 4 vCPU, 6,024 MiB RAM, 72,768 MiB disk |
| Deployed source | `feature/autofill-and-ui`, updated 3 December 2026 (no new release tag) |
| Application path | `/opt/unibridge` |
| Database | PostgreSQL 17 with pgvector, in Docker, bound to loopback |
| Registration | Disabled (`UB_ALLOW_REGISTRATION=0`) |

The `unibridge` API, Nginx, Docker/PostgreSQL, and Ollama services are active. Nginx serves the built web app, proxies `/api/` to the API, redirects HTTP to HTTPS, and serves the ACME challenge path. The Let’s Encrypt IP certificate is installed. Certbot’s renewal timer is enabled, a deploy hook reloads Nginx after renewal, and `certbot renew --dry-run` succeeded on 1 December 2026.

Ollama is installed on the VPS. The available local models include `qwen3:4b`, `qwen3:4b-instruct`, `qwen3:1.7b`, and `bge-m3`. Ollama is limited to one loaded model and one parallel request to fit the VPS memory. The OpenRouter credential is stored only in `/opt/unibridge/.env`; it is never committed. On 2 December 2026, a minimal server-to-OpenRouter request to the configured assistant model returned HTTP 200 in 0.9 seconds; all three configured cloud model IDs appeared in the provider catalogue. This verifies provider connectivity, not an authenticated browser chat.

The database has the UniBridge schema and migrations `001–018`. It was initialized for the new VPS and a basic demo teacher account was recreated. The previous VPS held test data, so no production user records were transferred. Before the 3 December update, a PostgreSQL custom-format backup and a web-build archive were saved under `/var/backups/unibridge/`; the database backup was checked with `pg_restore -l`.

## Previous server: PS Cloud test VPS

PS Cloud hosted the earlier test deployment. Its project was removed from the provider dashboard on 2 December 2026. The current web and desktop source uses the ON1X server above; the former server is not an API dependency. Final billing for the removed project is handled by PS Cloud.

## What changed

| Area | Previous test VPS | Current ON1X VPS |
| --- | --- | --- |
| Compute | 1 vCPU / 4 GiB RAM | 4 vCPU / about 6 GiB RAM |
| Public endpoint | Retired test endpoint | `201.24.201.50` |
| App source | `v0.4.7` test deployment | Integration branch, updated 3 December 2026; no new release tag |
| Database | Test instance | PostgreSQL 17 + pgvector with migrations `001–018`; demo account recreated, no production data copied |
| Web security | Old endpoint/certificate | HTTPS on the new IP, HTTP redirects to HTTPS, certificate renewal and Nginx reload automated |
| Local AI | Limited by 1 vCPU / 4 GiB RAM | Ollama on VPS, with a single-model memory limit; `qwen3:4b-instruct` added for faster direct chat replies |

The desktop shell’s remote URL and Tauri allowlist point to `https://201.24.201.50/`. The `v0.4.9` desktop release includes this endpoint; older installed copies need that update.

## Verification

On 1 December 2026, the new HTTPS endpoint was checked from outside the VPS:

- `/` returned HTTP 200.
- The production JavaScript bundle returned HTTP 200.
- `/api/health` returned `{"status":"ok"}` with HTTP 200.
- HTTP on port 80 returned a permanent redirect to HTTPS.
- Let’s Encrypt production issuance and a Certbot renewal dry run succeeded.
- `nginx -t` passed; `nginx`, `unibridge`, `docker`, and `ollama` were active.

After deploying commit `10411a6` on 2 December 2026, the website and `/api/health` both returned HTTP 200 from outside the VPS. The API, Ollama, Nginx, and Docker services were active; the database reported migration `015`. The local API suite passed 51 of 51 tests and the production web build succeeded before deployment.

On 3 December 2026, the integration branch was fast-forwarded without rewriting colleague commits. The API suite passed 71/71 and the production web build passed before rollout. A verified PostgreSQL backup and web archive were saved, migrations `016–018` applied, the server build completed, and the API was restarted. The new site loaded in a browser, the demo teacher signed in, and a general assistant question received an OpenRouter answer with **Cloud connected** shown in the UI. The server reached OpenAlex and the public ORCID API with HTTP 200. A one-run timing check measured 1.35 seconds for the configured cloud assistant model and 35.16 seconds for local `qwen3:4b`; these are observations, not response-time guarantees. New desktop page-capture permissions have not been released or compiled in this environment.

IP-address certificates from Let’s Encrypt are short-lived (160 hours, about 6 days), so the automatic renewal timer and deploy hook are essential. See the [Let’s Encrypt Certbot instructions](https://letsencrypt.org/2026/03/11/shorter-certs-certbot).

## Operational notes

- The production URL is `https://201.24.201.50/`; the previous endpoint is not expected to work.
- Keep provider ingress for TCP 80 and 443 available for HTTP-to-HTTPS service and ACME validation. The VPS UFW already allows 22, 80, and 443.
- Keep the database bound to loopback and continue storing secrets only in `/opt/unibridge/.env` with restrictive permissions.
- Do not put real passwords, API keys, SSH private keys, database dumps, or personal user data in GitHub.

## Main integration and import fixes (3 December 2026)

All remote branches are included in the main integration without force-pushing. This update adds CV/document upload with automatic AI extraction and an explicit review queue, direct author-to-publication discovery, visible publication import actions, and private PDF/full-text attachments (one of each per publication; PDF up to 5 MB). Migration 019 stores attachments with publication ownership and cascade deletion.

Assistant requests can be cancelled and have a client deadline. Cloud consent can be enabled after a local conversation. Theme surfaces and user-message contrast are corrected; the guide can be skipped and is marked seen on first display. New workflow labels have Russian and Kazakh translations.

Validation: 71 API tests passed, including attachment ownership/download checks and rejection of unaccepted source data. Production web build passed. Before rollout, a PostgreSQL custom-format dump was verified using pg_restore --list; the environment file and previous web bundle were backed up under /var/backups/unibridge. Provided OneDrive client/tenant/redirect settings were added; the existing encryption key was preserved. An actual Microsoft sign-in remains necessary to verify account-specific consent and folder synchronization. No desktop release or tag is created by this update.

Follow-up: manual text entry was removed at the owner’s request. Uploaded PDF/DOCX/XLSX/CSV documents become owner-scoped sources (migration 020), trigger academic extraction, and expose both record review and profile suggestions in the autofill dialog. Confirmed projects and certificates populate the profile’s research-project and professional-development collections. Confirmation and destination writes are atomic. Scanned PDFs without a text layer currently require OCR and produce an explicit error.

The live OpenAlex work lookup returned HTTP 400 because sort=-publication_date was invalid. After changing to sort=publication_date:desc, the same public ORCID query returned HTTP 200, total 57, first page 25. This was a query bug, not an observed rate-limit failure.
