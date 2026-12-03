# UniBridgeAI project context

This file records current architecture and working conventions. Verify live deployment state before changing the server; repository changes are not deployed automatically.

## Architecture

- React web client: `apps/web`; Express API: `apps/api`; PostgreSQL 17 with pgvector; optional Tauri desktop shell.
- The shared deployment is on ON1X Cloud at <https://201.24.201.50/>. Nginx serves the web build and proxies `/api/` to the API. `/api/health` is the basic public health check.
- The old PS Cloud test project was removed from its provider dashboard on 2 December 2026. Current web and desktop code does not call that server. Historical details are in `docs/SERVER_DEPLOYMENT_STATUS.md`.
- VPS secrets are kept outside Git in `/opt/unibridge/.env` (mode 640, readable by the service group). Never copy passwords, private keys, or API tokens into source, commits, logs, or chat.

## AI

- Local inference uses Ollama on the same VPS as the API, normally at `http://127.0.0.1:11434`. Chat models and the `bge-m3` embedding model serve different purposes; do not offer the embedding model for chat.
- Cloud inference uses OpenRouter and the server-side `OPENROUTER_API_KEY`. The saved `cloud_record_ai` grant permits only read-only academic-record tools; a page snapshot still needs per-chat consent. The grant can be revoked in Data access. A configured key is not proof of a successful provider response; the UI distinguishes configured and connected states.
- The server must not depend on Ollama availability to answer a cloud chat request.

## Branches and releases

- `main` is the integration branch by the owner’s explicit instruction on 3 December 2026. All remote feature branches were reviewed and merged without rewriting their history.
- Feature branches remain historical inputs. The merged file-profile endpoints use only accepted snapshots, require confirmation for imports, and require permission for public DOI lookups.
- Pushing code runs CI but does not deploy the VPS. Version tags trigger the desktop release workflow. Make a release only when the owner asks.
- Owner preference recorded 3 December 2026: deliver website updates to the ON1X site without creating a desktop release. Keep the shared React changes in Git so a later Windows/macOS release can include them, but create no release tag or installers until the owner explicitly requests one.
- The ON1X VPS was manually updated from the integration branch on 3 December 2026; migrations reached `018`. Check the live commit before assuming later pushes are deployed.

## Data and migrations

- Apply SQL migrations in numerical order from `apps/api/migrations`. Current source range is `001`–`020`; never renumber an applied migration. Migration 016 stores owner-scoped source links, 017 adds opt-in access scopes, and 018 stores bounded public ORCID suggestions and poll state.
- The new VPS database was initialized separately with a demo account. The former PS Cloud data was test data; no production records were transferred.
- Keep the colleagues' `AutofillDialog.jsx` as the profile autofill UI. The separate history module records lookup and apply events. The duplicate `Autofill.jsx` is removed.

## Local checks

- `npm ci`
- `npm test`
- `npm run build`
- Local demo preview: set `UB_DEMO_DATA=1`, then `npm run dev:local` (API port 3001, web port 5173). Demo data is local only.
- Check `git diff --check` before committing. Recheck the remote branch immediately before a non-force push and integrate any concurrent work.

## Known external dependencies

OpenRouter, Ollama, ORCID, OpenAlex, and OneDrive require live services for end-to-end checks. OpenAlex discovery and public ORCID suggestions are opt-in; they never auto-confirm a publication. LinkedIn and ResearchGate are page-import sources, not live API integrations. Do not describe stubbed tests as live verification.

- Owner clarification: no manual copy/paste of profile data. Users provide account links/authorization and CV/documents; AI extracts profile suggestions and academic drafts. Keep explicit review before saving publications, projects and certificates. Do not advertise arbitrary-account synchronization without a working connector.
