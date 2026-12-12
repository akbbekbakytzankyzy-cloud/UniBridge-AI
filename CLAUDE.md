# UniBridgeAI project context

This file records current architecture and working conventions. Verify live deployment state before changing the server; repository changes are not deployed automatically.

## Architecture

- React web client: `apps/web`; Express API: `apps/api`; PostgreSQL 17 with pgvector; optional Tauri desktop shell.
- The shared deployment is on ON1X Cloud at <https://201.24.201.50/>. Nginx serves the web build and proxies `/api/` to the API. `/api/health` is the basic public health check.
- The old PS Cloud test project was removed from its provider dashboard on 2 December 2026. Current web and desktop code does not call that server. Historical details are in `docs/SERVER_DEPLOYMENT_STATUS.md`.
- VPS secrets are kept outside Git in `/opt/unibridge/.env` (mode 640, readable by the service group). Never copy passwords, private keys, or API tokens into source, commits, logs, or chat.

## AI

- Local inference uses Ollama on the same VPS as the API, normally at `http://127.0.0.1:11434`. Chat models and the `bge-m3` embedding model serve different purposes; do not offer the embedding model for chat.
- Cloud inference uses OpenRouter and the server-side `OPENROUTER_API_KEY`. A configured key is not proof of a successful provider response; the UI distinguishes configured and connected states.
- **One cloud permission (`cloud_ai`, migration 028).** The owner turns on "Use OpenRouter for my academic AI tasks" once in Data access. While it is on, these functions try OpenRouter first and do not ask again: autofill, page and document imports, CV extraction, field mapping, and the assistant (including questions about records and saved page snapshots). Without it, the local model is the default and each request asks for consent, as before. Turning `cloud_ai` off also withdraws the older grants `cloud_profile_ai` and `cloud_record_ai`, which still count when they are on their own (`apps/api/src/cloud-grant.js`).
- Stays local regardless of consent: embeddings (always `bge-m3` through Ollama), expert-search vectors, contact and HR fields (phone, email, department, position, employment fraction, hire date, IIN) in cloud prompts, and the local fallback when the cloud fails.
- Not implemented yet: a personal "prefer local model" setting.
- The server must not depend on Ollama availability to answer a cloud chat request.
- Verified only with tests that use fake model clients. Do not describe a live OpenRouter run as verified unless it was run against the real provider.

## Research discovery (migrations 027–030)

- Publication abstracts are stored in `publications.abstract` (manual entry; OpenAlex abstract import is not implemented).
- Research interests live in `faculty_profiles.research_interests`. A profile vector in `faculty_research_vectors` (1024 dimensions for `bge-m3`) is rebuilt only when its source text changes.
- Expert search (`GET /api/faculty/experts`) returns other teachers only if they granted `expert_search`. It never returns the requester and shows only name and a short interests snippet.
- The co-author graph (`GET /api/faculty/coauthors`) is built only from the owner's own publications. Author strings are split on semicolons, otherwise on commas, so "Smith, J." style names can be split.
- Projects and grants (`research_projects`, `project_publications`) link to the owner's own publications only.
- Nightly assistant check (`apps/api/src/agent-suggestions.js`, migration 031). Only when the owner grants `agent_discovery`, OpenAlex is asked once a day for works linked to the owner's ORCID iD. The name is never sent. Works go to a suggestion queue on the Publications tab. The owner adds each one (it becomes an unverified publication) or dismisses it. Nothing is inserted automatically.
- GROBID (PDF metadata service) and public profile pages were considered and deliberately not built.

## Branches and releases

- `main` is the integration branch by the owner’s explicit instruction on 3 December 2026. All remote feature branches were reviewed and merged without rewriting their history.
- Feature branches remain historical inputs. The merged file-profile endpoints use only accepted snapshots, require confirmation for imports, and require permission for public DOI lookups.
- Pushing code runs CI but does not deploy the VPS. Version tags trigger the desktop release workflow. Make a release only when the owner asks.
- Owner preference recorded 3 December 2026: deliver website updates to the ON1X site without creating a desktop release. Keep the shared React changes in Git so a later Windows/macOS release can include them, but create no release tag or installers until the owner explicitly requests one.
- Commit or push only when the owner asks in that message. Merge to `main` only through a pull request, and only after the owner says to open one. `main` is protected by a ruleset (pull request, approval, checks `test` and `deskstop`).
- Do not modify or merge the work on `feature/timetable-gradebook` or `wip/profile-from-files`. Those branches belong to a colleague.

## Server state

- The ON1X VPS was updated from the integration branch on 3 December 2026 (migrations to `018`) and again on 11 December 2026 (migration `024` applied, `/api/health` ok, new web build served).
- Migrations `025`–`030` exist in the repository but are not applied on ON1X. Apply them in numerical order only when the owner asks for a server update, and check the live commit before assuming any later push is deployed.

## Data and migrations

- Apply SQL migrations in numerical order from `apps/api/migrations`. Current source range is `001`–`031`; never renumber an applied migration.
- Key migrations: `016` owner-scoped source links; `017` opt-in access scopes; `018` bounded public ORCID suggestions and poll state; `024` `cloud_profile_ai` scope; `025` name spellings; `026` change log (`audit_events`); `027` abstracts, research interests, expert vectors and the `expert_search` scope; `028` the `cloud_ai` scope; `029` changed-record ORCID candidates; `030` research projects and links; `031` assistant suggestion queue and the `agent_discovery` scope.
- The ORCID checker (`apps/api/src/orcid-poller.js`) runs about once a day per owner. It offers new works and changed records for review. It never writes a publication without the owner's answer.
- The new VPS database was initialized separately with a demo account. The former PS Cloud data was test data; no production records were transferred.
- Keep the colleagues' `AutofillDialog.jsx` as the profile autofill UI. The separate history module records lookup and apply events. The duplicate `Autofill.jsx` is removed.

## Frontend conventions

- Plain CSS, no CSS framework. Global styles live in `apps/web/src/style.css`; the portal shell overrides live in `apps/web/src/canvas.css`. Check both before styling a control.
- `style.css` gives `.text-button` an underline and link colour. Remove it with `text-decoration: none` in the relevant scope (as done for `.account-menu`, `.nt-menu` and the task index) rather than by changing the shared class.
- `canvas.css` uses `!important` on shell buttons and checkboxes. A new control inside `.shell` may need the same overrides or it will inherit the gradient.
- Use the classes that already exist: `panel` for sections, `secondary` and `text-button` for secondary actions, `name-variant-form` for a short label-plus-button row, `muted` for helper text, `error` with `role="alert"` for errors.
- All visible text goes through `t("…")` from `apps/web/src/i18n.jsx`. Each block is an array of `[English, Russian, Kazakh]` rows added before `LocaleContext`. Check for an existing key before adding one; several keys (Remove, Next, Close, Previous, Search) are already present in more than one block, and esbuild warns about duplicates. Those warnings are older than current work.
- Heavy libraries are loaded on demand. `vis-network` is imported only when the co-author graph is opened (`CoauthorGraph.jsx`).
- A repeated consent question is hidden when `cloud_ai` is granted (`cloudAccess.js`, `useCloudAiGranted`). Keep that pattern for any new cloud-backed screen, and keep the server check as the real gate.
- Check the page in a browser after UI changes. Log in once per dev-server start: the login rate limit is per process and returns HTTP 429 after repeated attempts.

## Local checks

- `npm ci`
- `npm test` (runs the API test suite, currently 87 tests)
- `npm run build` (web build)
- Local demo preview: set `UB_DEMO_DATA=1`, then `npm run dev:local` (API port 3001, web port 5173). Demo data is local only.
- Check `git diff --check` before committing. Recheck the remote branch immediately before a non-force push and integrate any concurrent work.
- Do not print or store the demo login from `data/local-access.txt` in logs or chat.

## Known external dependencies

OpenRouter, Ollama, ORCID, OpenAlex, and OneDrive require live services for end-to-end checks. OpenAlex discovery and public ORCID suggestions are opt-in; they never auto-confirm a publication. LinkedIn and ResearchGate are page-import sources, not live API integrations. Do not describe stubbed tests as live verification.

- Owner clarification: no manual copy/paste of profile data. Users provide account links/authorization and CV/documents; AI extracts profile suggestions and academic drafts. Keep explicit review before saving publications, projects and certificates. Do not advertise arbitrary-account synchronization without a working connector.
- Confirmed by the owner on 12 December 2026 (option 2): the assistant may search for the owner's publications and updates and prepare them, but the owner adds each one with one click. Automatic insertion into the profile is not allowed. Web search by name beyond ORCID and OpenAlex is not built and needs separate consent first.
