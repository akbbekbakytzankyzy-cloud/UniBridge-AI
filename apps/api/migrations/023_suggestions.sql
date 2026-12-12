-- Suggestions wait for the owner's decision. Nothing is added to task lists until
-- the owner accepts it. Sources: a deadline found in an imported message, or a
-- task the assistant proposed in chat.
CREATE TABLE suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('task_from_message','task_from_assistant')),
  source_message_id uuid REFERENCES inbox_messages(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) <= 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  deadline date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
-- One suggestion per imported message, so a dismissed one does not come back.
CREATE UNIQUE INDEX suggestions_message_once ON suggestions(owner_id, source_message_id) WHERE source_message_id IS NOT NULL;
CREATE INDEX suggestions_owner_open ON suggestions(owner_id, status, created_at);
