# Privacy notice (draft, not for publication)

Draft written from the code as it stands. It must be reviewed by a lawyer and completed by the owner
before any user sees it. Items marked TBD are not decided.

## What the portal stores

- Account details: name, email, role.
- Faculty profile: the fields you enter, including identifiers you choose to add (ORCID, OpenAlex ID).
- Publications and academic records you save, with their verification status.
- Task lists, deadlines and suggestions you accept or dismiss.
- Files and page snapshots you import, after you review them.
- Consent choices in Data access, with the time each choice changed.

## What is read, and only when you allow it

- Email metadata and, separately, email content: only after you turn them on in Data access. Nothing is
  read before that. Turning a scope off stops future reading.
- Public ORCID works and public OpenAlex records: only when you allow these checks. They never add a
  publication without your review.
- OneDrive files: only the folders you connect.
- Academic record data sent to a cloud model: only with consent for the chat or the saved cloud permission.
  Otherwise the answer comes from the local model on the server.

## Where AI processing happens

- Local model: runs on the portal's own server (Ollama). Nothing leaves that server.
- Cloud model: OpenRouter, through the server's key, only for the cases above. The provider's own
  retention rules apply to that traffic (TBD: confirm the OpenRouter data-retention setting).

## Retention and deletion

- TBD by the owner: how long imported messages, drafts and backups are kept.
- Backups: a nightly database dump kept for 14 days by the script in `tools/backup-postgres.sh`
  (confirm this with the owner before publishing).

## Your rights

- TBD by the owner: how to request export or deletion, and who answers the request.

## Contact

- TBD by the owner.
