-- Microsoft 365 sign-in for Outlook mail and Teams chats (Microsoft Graph).
-- Each user connects their own account. OneDrive keeps its own connection table.
CREATE TABLE m365_connections (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  account_name text NOT NULL DEFAULT '',
  refresh_token_enc text NOT NULL,
  services text[] NOT NULL DEFAULT '{}',
  last_error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Short-lived OAuth state for the sign-in redirect (PKCE verifier and requested services).
CREATE TABLE m365_auth_states (
  state_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_verifier text NOT NULL,
  services text[] NOT NULL,
  expires_at timestamptz NOT NULL
);
