-- Short-lived codes pair a user-authorized browser extension without sharing
-- the UniBridge password. Long-lived extension tokens are stored as hashes.
CREATE TABLE browser_extension_pair_codes (
  code_hash text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX browser_extension_pair_codes_owner ON browser_extension_pair_codes(owner_id, created_at DESC);

CREATE TABLE browser_extension_tokens (
  connection_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  token_hash text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT 'UniBridge browser extension',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX browser_extension_tokens_owner ON browser_extension_tokens(owner_id, created_at DESC);
