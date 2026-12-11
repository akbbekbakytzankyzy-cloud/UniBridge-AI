# Product readiness: staged status

Status as of the current working tree. Nothing here is committed or deployed; the live server still
runs the commit recorded in `SERVER_DEPLOYMENT_STATUS.md` until the owner asks for an update.

## Stage 0: stabilise the current product

| Item | Status |
| --- | --- |
| (a) Visible English text in the web app translated to Russian and Kazakh | Done. Checked on every teacher page in both languages. Product names (OneDrive, AITU LMS, MyDU, MIT, Digital University) stay in English on purpose. Browser-formatted dates in Kazakh still come out in an English pattern. |
| (b) Unfinished areas labelled honestly | Done for mail (Outlook is not connected), drafts (not sent to departments), and the planned academic pages (study plan, registration, library, thesis), which now say they are being prepared. Scopus and LinkedIn remain "not connected". |
| (c) Server reliability | Documented, not run. See `OPERATIONS_RUNBOOK.md` (restart policy, nightly backup script `tools/backup-postgres.sh`, health checks). The owner must run these on the VPS. |

## Stage 1: teacher daily flow

| Item | Status |
| --- | --- |
| Dashboard "Today": classes today, tasks due today, next classes, grades waiting | Done and checked in the browser. |
| Course creation from the timetable and gradebook | Built: a button opens "My courses" when no course exists. Not browser-verified, because the demo teacher already has courses. |
| Notion-style task rows: Enter, Backspace, Ctrl+Enter, Tab indent, heading and note blocks | Done. Migration `022_task_blocks.sql` adds `kind` and `indent`. Saved and reloaded in the browser. |
| LMS deadlines and news on the dashboard | Not done. The app has no LMS or news source. Adding either needs a connector or an agreed source; no placeholder data is shown. |

## Stage 2: assistant

| Item | Status |
| --- | --- |
| Identity question ("what is my name") answered from the account without a model call | Done. Unit-tested for Russian and English. The Kazakh wording has not been checked by a native speaker. |
| Assistant proposes tasks without writing them | Done. The `suggest_task` tool writes only to the suggestions table, and only when the owner has allowed the AI assistant in Data access. |
| Response speed | Not guaranteed. The server's earlier measurement was 1.35 s for the cloud model and 35 s for local `qwen3:4b`. Token streaming is not implemented. |

## Stage 3: automation

| Item | Status |
| --- | --- |
| Lightbulb suggestions: Yes / No / Change | Done. A deadline in an imported message, or a task the assistant proposed, appears in the Suggestions panel. Nothing reaches a list until the owner accepts it. Tested end to end in the browser. |
| Rules "email to task" | Partly. Deadlines in subject or body become suggestions once per message, and dismissed ones do not return. Full rule editing and an action log beyond accepted/dismissed are not built. |
| Outlook and Teams reading | Not done. Needs a Microsoft Entra app registration with the university's approval. Teams chat reading also needs its Graph permission verified. |

## Stage 4: release readiness

| Item | Status |
| --- | --- |
| API tests | 76 of 76 pass (`npm test --workspace apps/api`). |
| Web build | Passes. Duplicate-key warnings in the Kazakh dictionary predate this work. |
| Dependency audit (production) | 8 findings, all from `exceljs` 4.4.0 and its dependencies (2 high, 6 moderate). npm offers only a downgrade to 1.7.0 from 2019, which is not a fix. `exceljs` reads `.xlsx` files from the user's OneDrive; files are capped at 5 MB and 100 per sync. The owner must decide between replacing the reader and removing `.xlsx` from OneDrive sync. |
| Privacy notice | Draft only, in `PRIVACY_NOTICE_DRAFT.md`. Needs legal review and retention periods from the owner. |
| License | Not chosen. Owner decision. |
| Mobile layout | Not changed, by the owner's instruction. |
| End-to-end test suite in CI | Not built. Verification so far used targeted browser scripts. |

## Blockers that need a person

1. Run the runbook on the VPS (restart policy, backups, health).
2. Choose the `.xlsx` option for OneDrive sync (replace the reader or drop the format).
3. Name an LMS or news source, or confirm these stay out of the product.
4. Register the Microsoft Entra app with the university to enable Outlook and Teams.
5. Decide the default assistant model (cloud or local) and retention periods for the privacy notice.
6. Approve a commit and push when ready. Nothing has been committed in this round.
