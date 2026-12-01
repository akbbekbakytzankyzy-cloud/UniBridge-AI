# UniBridgeAI server migration and current status

Last checked: 2 December 2026. This document records the active VPS, the retired test VPS, and the checks performed during migration. It contains no passwords, private keys, or API tokens.

## Current server: ON1X Cloud

| Property | Current value |
| --- | --- |
| Provider / VM | ON1X Cloud, `vm-unibridgeai.on1x.cloud` |
| Public IPv4 / site | `201.24.201.50` / <https://201.24.201.50/> |
| Operating system | Ubuntu 24.04.4 LTS |
| Resources | 4 vCPU, 6,024 MiB RAM, 72,768 MiB disk |
| UniBridge release | `v0.4.8`, commit `9dd04e5` |
| Application path | `/opt/unibridge` |
| Database | PostgreSQL 17 with pgvector, in Docker, bound to loopback |
| Registration | Disabled (`UB_ALLOW_REGISTRATION=0`) |

The `unibridge` API, Nginx, Docker/PostgreSQL, and Ollama services are active. Nginx serves the built web app, proxies `/api/` to the API, redirects HTTP to HTTPS, and serves the ACME challenge path. The Let’s Encrypt IP certificate is installed. Certbot’s renewal timer is enabled, a deploy hook reloads Nginx after renewal, and `certbot renew --dry-run` succeeded on 1 December 2026.

Ollama is installed on the VPS. The available local models include `qwen3:4b`, `qwen3:4b-instruct`, `qwen3:1.7b`, and `bge-m3`. Ollama is limited to one loaded model and one parallel request to fit the VPS memory. The OpenRouter credential is stored only in `/etc/unibridge/unibridge.env`; it is never committed. A cloud-model request was verified during server setup.

The database has the UniBridge schema and migrations `001–011`. It was initialized for the new VPS and a basic demo teacher account was recreated. The previous VPS held test data, so no production user records were transferred. A compressed post-migration database backup was created under `/var/backups/unibridge/` and verified with `gzip -t`.

## Previous server: PS Cloud test VPS

| Property | Previous value |
| --- | --- |
| Provider / project | PS Cloud, project `kz-uni-1` (`20529`) |
| VM | `unibridge-api-01` |
| Public IPv4 | `80.247.203.210` |
| Operating system / resources | Ubuntu 24.04 LTS, 1 vCPU, 4 GiB RAM |
| Role | Test deployment; not the current website/API endpoint |

The PS Cloud project was shown as blocked after its balance ran out. The old IP no longer serves the current site and is not a redirect to the new VPS. Use the ON1X address above. The old server should be treated as retired; confirm its final deletion or billing state in the provider console.

## What changed

| Area | Previous test VPS | Current ON1X VPS |
| --- | --- | --- |
| Compute | 1 vCPU / 4 GiB RAM | 4 vCPU / about 6 GiB RAM |
| Public endpoint | `80.247.203.210` | `201.24.201.50` |
| App release | `v0.4.7` test deployment | `v0.4.8` |
| Database | Test instance | PostgreSQL 17 + pgvector with migrations `001–011`; demo account recreated, no production data copied |
| Web security | Old endpoint/certificate | HTTPS on the new IP, HTTP redirects to HTTPS, certificate renewal and Nginx reload automated |
| Local AI | Limited by 1 vCPU / 4 GiB RAM | Ollama on VPS, with a single-model memory limit; `qwen3:4b-instruct` added for faster direct chat replies |

The desktop shell’s remote URL and Tauri allowlist now point to `https://201.24.201.50/`. The source change is in this repository; desktop installers must be rebuilt and released before already-installed copies receive it.

## Verification

On 1 December 2026, the new HTTPS endpoint was checked from outside the VPS:

- `/` returned HTTP 200.
- The production JavaScript bundle returned HTTP 200.
- `/api/health` returned `{"status":"ok"}` with HTTP 200.
- HTTP on port 80 returned a permanent redirect to HTTPS.
- Let’s Encrypt production issuance and a Certbot renewal dry run succeeded.
- `nginx -t` passed; `nginx`, `unibridge`, `docker`, and `ollama` were active.

IP-address certificates from Let’s Encrypt are short-lived (160 hours, about 6 days), so the automatic renewal timer and deploy hook are essential. See the [Let’s Encrypt Certbot instructions](https://letsencrypt.org/2026/03/11/shorter-certs-certbot).

## Operational notes

- The production URL is `https://201.24.201.50/`; the old IP is not expected to work.
- Keep provider ingress for TCP 80 and 443 available for HTTP-to-HTTPS service and ACME validation. The VPS UFW already allows 22, 80, and 443.
- Keep the database bound to loopback and continue storing secrets only in `/etc/unibridge/unibridge.env` with restrictive permissions.
- Do not put real passwords, API keys, SSH private keys, database dumps, or personal user data in GitHub.
