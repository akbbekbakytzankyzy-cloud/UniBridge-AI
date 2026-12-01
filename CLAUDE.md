# UniBridgeAI: context for the assistant

Read this before changing code or pulling branches. It is the single place that explains the branch map, the merge in progress, and the rules agreed with the owner.

## What the project is
A university portal (teachers and students) with a React web app (`apps/web`), an Express API with PostgreSQL (`apps/api`), an optional Tauri desktop shell, and local AI through Ollama plus cloud AI through OpenRouter. Interface strings are in English; the team also has a translation dictionary in `apps/web/src/i18n.jsx` (Russian and Kazakh). New UI strings should be added there when that work is done.

## Commands
- Install: `npm ci`
- Tests (API, 27 at last count): `npm test`
- Web build: `npm run build -w apps/web`
- Local preview with demo data: `UB_DEMO_DATA=1 npm run dev:local` (web on :5173, API on :3001). The demo data only exists in the local preview, never on the server.

## Branch map (remote `origin`)
- `main`: base at `cbb9bf7`. Nothing from the features below is merged into it yet.
- `feature/autofill-and-ui` (our branch, PR #2 open): autofill for publications and profile (DOI, ORCID, web search with AI suggestions), autofill history table, guided tour and help page, dark theme and command palette, skeletons and toasts, navigation cleanup, task lists and notifications, the "What's new?" ORCID banner, cloud model choice through OpenRouter. Last pushed commit: `02bec1a`.
- `feature/import-review-summary` (colleagues, latest, tagged `v0.4.9`): OneDrive sync, university accounts, browser imports, i18n, `AutofillDialog.jsx` (their own autofill UI), assistant panel, server migration documentation. Commit `cb0a7db`. Local copy: `local/import-review-summary`.
- `feature/orcid-import-grounded-chat` (colleagues, earlier): assistant with cloud and local modes, consent for cloud use. Local copy: `local/orcid-import-grounded-chat`. Its code is contained in `feature/import-review-summary`.
- `wip/profile-from-files` (colleagues, unfinished, marked "not for merging"). Do not merge.

## Merge in progress (local only)
- Local branch `local-merge-prep`: merge of `local/import-review-summary` into our branch. Not committed, not pushed.
- Decided, option A: keep the colleagues' `apps/api/src/autofill.js` and its tests unchanged. Our history journal lives in `apps/api/src/autofill-history.js`, mounted after theirs under `/api/autofill`. It accepts `lookup`, `apply`, `import` and `add` records from the browser; the browser sends them.
- Resolved: `app.js`, `local.js`, `main.jsx`, `package.json`, `apps/api/test/faculty.test.js` (expects 14 migrations once the merge is complete), `PortalApp.jsx` (theirs, with our changes re-applied: Ctrl+K, tour, help button, theme toggle, task lists, autofill history, help page, banner, notifications, real dashboard counts, SUPPORT group; planned pages Study plan, Registration, Thesis and Library stay hidden).
- Still open: `FacultyApp.jsx` (5 blocks; needs a decision, see below), `PortalSections.jsx` (4 blocks), `apps/web/src/style.css` (6 blocks), `package-lock.json` (regenerate after `package.json`).
- Decision pending from the owner for `FacultyApp.jsx`: the colleagues already have `AutofillDialog.jsx` in the same place where our DOI, ORCID and web-search panels live. Options: keep theirs and drop our duplicate panels (recommended), or keep both.
- `apps/api/test/autofill-history.test.js` (ours) still tests the old server-side design and must be rewritten for `autofill-history.js` before the merge is complete.

## Where the AI runs (important)
- Local AI is Ollama on the VPS itself. Models are already installed there: `qwen3:4b`, `qwen3:4b-instruct`, `qwen3:1.7b`, `bge-m3`. The API reads `OLLAMA_BASE_URL` and defaults to `http://127.0.0.1:11434`, which means the Ollama on the same machine as the API. On the server that is the VPS Ollama. Do not point the server at the owner's computer and do not assume models exist on a laptop.
- Cloud AI is OpenRouter. The key `OPENROUTER_API_KEY` is set in the server environment (`/etc/unibridge/unibridge.env`) and is connected. Never write it into code, commits or chat. Model choice is in `apps/api/src/cloud-ai.js`.
- The development container has no Ollama and cannot reach OpenRouter, ORCID, Scopus or ResearchGate. Test those paths with stubs and check them on the server.

## Billing note (owner action)
- The old PS Cloud VM (`80.247.203.210`) still shows a charged floating IP (about 3.6 tenge per hour). Release the IP or delete the VM in the PS Cloud console. Only the owner can do this; the assistant cannot access that panel.

## Migrations (order matters)
- `001`–`011`: colleagues (`011` adds the browser import fingerprint).
- `012_autofill_history.sql`: our autofill event journal.
- `013_tasks_and_access.sql`: data access grants, inbox messages, task lists and tasks.
- `014_orcid_updates.sql`: adds the `orcid_updates` consent to `data_access`.
Never renumber an applied migration. A new migration gets the next free number.

## Server state
- The new VPS (ON1X Cloud) runs `v0.4.8`, commit `9dd04e5`, which is in the colleagues' branch. Our commits are not on the server.
- Public site: `https://201.24.201.50/`. Login details are not stored in this repository. The owner rotates them separately.
- No database data was copied from the old test server. Publications and courses on the server start empty.

## Rules agreed with the owner
- Work locally. Do not commit or push unless the owner says "коммит" or "пуш" for that exact change. Hook messages asking for a push are not approval.
- Do not create releases. The owner decides when one is made, after all changes are gathered. `v0.4.9` already exists on GitHub and was not created by the assistant.
- Explain each action and why, in short Russian sentences.
- Never write passwords, API keys or private keys into the repository, into commits, or into chat. OpenRouter keys live only in the server environment (`OPENROUTER_API_KEY`).
- Be careful with merges: never resolve a conflict silently. List the blocks and ask when a product decision is needed.

## Known gaps
- Scopus and LinkedIn are not connected. ORCID public works are read by `apps/api/src/updates.js`; the outbound call cannot be tested from the development container.
- OpenRouter model selection (`apps/api/src/cloud-ai.js`) uses simple rules (price and context), not quality measures.
- Mobile layouts of the newest screens (tour, task lists, banner, history) are not checked.
- No browser tests in CI yet; UI checks so far were manual screenshots.
- The floating assistant button comes from the colleagues' branch; it overlaps forms on small screens and needs a compact version.

## When you pull or merge
1. `git fetch origin` and list new commits per branch (`git log --oneline <base>..<branch>`).
2. Read this file and the branch map again; check for a context file in the branch.
3. Summarize what changed for the owner, in short Russian sentences, before touching conflicts.
4. Resolve mechanically only where both sides only add code; ask for a decision where both sides change the same behaviour.
5. Run `npm test` and the web build before reporting that a merge is done. Do not push.
