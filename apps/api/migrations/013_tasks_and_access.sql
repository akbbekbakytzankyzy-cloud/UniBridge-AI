-- Per-user data access choices. Nothing is read until the user grants it.
CREATE TABLE data_access (
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('mail_metadata','mail_content','ai_assistant')),
  granted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, scope)
);
-- Messages the user chose to import. Outlook sync is not connected yet.
CREATE TABLE inbox_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  sender text NOT NULL DEFAULT '' CHECK (length(sender) <= 200),
  subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 300),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','demo'))
);
CREATE INDEX inbox_messages_owner_time ON inbox_messages(owner_id, received_at);
-- Task lists. A draft may be incomplete; a saved list has every required field.
CREATE TABLE task_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  list_date date NOT NULL,
  template text NOT NULL DEFAULT 'checklist' CHECK (template IN ('checklist','table')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','saved')),
  created_by text NOT NULL DEFAULT 'manual' CHECK (created_by IN ('manual','ai','rules')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_lists_owner_date ON task_lists(owner_id, list_date);
CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id uuid NOT NULL REFERENCES task_lists(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  deadline date,
  done boolean NOT NULL DEFAULT false
);
CREATE INDEX tasks_list ON tasks(list_id, position);
