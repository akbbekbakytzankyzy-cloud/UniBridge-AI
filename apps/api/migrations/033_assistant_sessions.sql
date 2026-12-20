-- Existing v2 pairing codes and tokens remain mapping-only. Only a signed-in
-- teacher can explicitly link a library session. Web logout deletes that link.
ALTER TABLE browser_extension_tokens
  ADD COLUMN session_hash text REFERENCES sessions(token_hash) ON DELETE CASCADE;
CREATE UNIQUE INDEX browser_extension_linked_session ON browser_extension_tokens(session_hash);
