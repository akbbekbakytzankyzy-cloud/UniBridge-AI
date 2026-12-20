# UniBridgeAI

An independent digital university platform: learning, academic records, faculty profiles, research and campus services in one role-aware workspace. React + Express + PostgreSQL/pgvector, with a Windows/macOS Tauri shell. OpenRouter is the primary AI provider when configured; Ollama on the API server is the fallback. Automatic social-network scraping and semantic document retrieval are not connected.

[Чек-лист доработок UniBridge (PDF)](docs/UniBridge-Checklist-RU.pdf) · [Редактируемая версия (Word)](docs/UniBridge-Checklist-RU.docx)

## Implemented

- Teacher/student login, expiring server-side sessions and role checks.
- Faculty profile: employment, education, qualifications and awards.
- Manual publications with DOI validation and explicit unverified status.
- Private versioned HR/research exports in CSV or JSON.
- Shared field schema, revision conflict detection, ordered database migrations and integration tests.

Student accounts have their own dashboard, courses, contact profile and private request drafts. Students cannot access faculty data. Timetable and academic-record readers are prepared; scheduling/grade-entry editors, study plans, registration, advising and library workflows remain future work. DU and LMS are references only, not API dependencies. See `docs/UNIVERSITY_PORTAL.md` for verified scope.

## Download UniBridgeAI

**https://github.com/akbbekbakytzankyzy-cloud/UniBridge-AI/releases/latest** — Windows installer and macOS (Apple Silicon) disk image. The installed app updates itself from new releases. See `docs/DESKTOP.md`.

The release workflow also packages `UniBridgeAI-Form-Assistant.zip` for Chrome and Edge. Faculty can grant the extension read access to their current DU, MyDU or LMS profile, search public papers and review autofill in the portal. The UniBridge library uses a separate optional sign-in. The website build includes the ZIP in `downloads/`. See [installation and use](browser-extension/README.md) and [deployment](docs/BROWSER_ASSISTANT_RELEASE.md).

## Quick local preview (no Docker)

Requires Node.js 22.12+ or 24 LTS:

```powershell
npm.cmd ci
npm.cmd run dev:local
```

Open http://localhost:5173. Initial local-only account credentials are saved in ignored `data/local-access.txt`. This mode uses persistent embedded PostgreSQL (PGlite + pgvector) in `data/local-preview/`, not the shared PostgreSQL service. It is for development only. Keep real personnel data out of this preview.

An optional ignored `data/local-preview.json` selects another directory under `data`. The API reserves port 3001 before opening PGlite to prevent duplicate preview processes. Each successful startup saves a consistent snapshot under `data/backups/<directory>/` before serving requests. Backups contain private data and must not be committed. See `docs/LOCAL_DATABASE.md` for recovery and backup details, and `docs/OLLAMA.md` for local chat.

## PostgreSQL server

Requires Docker Desktop with Linux containers and PowerShell 7:

```powershell
./tools/start-database.ps1
$env:UB_INITIAL_PASSWORD = Read-Host 'Teacher password (12+ characters)' -MaskInput
npm.cmd run user:create -- teacher@example.edu "Teacher" teacher
Remove-Item Env:UB_INITIAL_PASSWORD
npm.cmd run dev
```

The setup script creates `.env` with random database credentials if it does not exist, starts PostgreSQL 17 with pgvector, waits for readiness and applies migrations. Existing configuration and volumes are preserved. Stop the local preview before starting the server-backed API: both use port 3001. Data is separate between modes.

On macOS, copy `.env.example` to `.env`, replace both example password occurrences with the same strong password, run `docker compose up -d --wait`, then `npm run db:migrate`. Provision users with the same CLI and a shell-specific hidden password prompt.

## User workflow

An administrator creates a teacher account. On first sign-in, the guide opens automatically. The teacher can save My profile and attach academic/work sites in **Link attachment**. A site link records a source for review; it does not save credentials or establish a live integration. The Windows desktop shell can capture an open page after a native confirmation; imported content stays in a review queue until accepted. OneDrive sync requires separate server configuration and authorization.

**Data access** controls saved permissions for academic-record questions, public ORCID updates and OpenAlex discovery. OpenAlex search also asks for confirmation on each query and presents author/publication candidates for review. New public ORCID works are checked in the background after opt-in and appear as suggestions on the dashboard. Nothing is added to publications automatically. The teacher can approve, dismiss or revoke access. The assistant uses read-only tools for saved records and prefers OpenRouter; without consent for record data it uses Ollama. General web search, LinkedIn/ResearchGate live APIs and automatic account discovery are not implemented.

Department-form downloads are snapshots of saved values. Templates are UniBridgeAI drafts; compatibility with DU/my.du is not claimed.

## Checks

```powershell
npm.cmd test
npm.cmd run build
```

Tests create disposable embedded PostgreSQL databases with pgvector. They exercise migration replay, auth, profile ownership, stale updates, publication isolation, private export snapshots and CSV escaping. No configured user database is changed by tests.

## Desktop and deployment

The desktop app bundles the local server, embedded database and web UI; installers and signed updates are published by `.github/workflows/release.yml` when a `v*` tag is pushed. See `docs/DESKTOP.md`. A shared server deployment still serves `/api` and the UI on one HTTPS origin with APP_ORIGIN and NODE_ENV=production.

The shared deployment runs on the ON1X Cloud VPS:

- Website: <https://201.24.201.50/>; API health: <https://201.24.201.50/api/health>.
- Administration: SSH as `root` with an authorized private key. Access must be granted to each administrator separately; no credentials are stored in Git.
- Services: Nginx serves the web build and proxies `/api/` to the local Node.js API. PostgreSQL 17 with pgvector runs in Docker on loopback; Ollama runs on the VPS for local AI.
- Deployment: pushing code runs CI, but does not deploy the VPS. Version tags trigger the desktop installer workflow. Server secrets are kept in `/opt/unibridge/.env`.

The site and API were updated manually on 3 December 2026 from the integration branch, with database migrations through `018`. This did not create a desktop installer release; new desktop page-capture permissions require a later desktop build.

The former PS Cloud test deployment was removed from its provider dashboard on 2 December 2026. Current web and desktop source does not call it. See [`docs/SERVER_DEPLOYMENT_STATUS.md`](docs/SERVER_DEPLOYMENT_STATUS.md) for migration details and verification.

## Documentation

- `docs/UNIVERSITY_PORTAL.md`: current portal modules, reference observations and verification.
- `docs/FACULTY_DATA_MODEL.md`: schema, API, local/server modes and next research module.
- `docs/ARCHITECTURE.md`: deployment and security decisions.
- `docs/RESEARCH_PLAN.md`: research prompts and evaluation plan.
- `docs/VERIFICATION.md`: checks and limitations.
