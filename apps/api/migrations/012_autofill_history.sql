-- Autofill history: one row per lookup or applied value, with its source,
-- time, format and size. Stores what was looked up and what was applied,
-- never the full text of web pages.
CREATE TABLE autofill_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  action text NOT NULL CHECK (action IN ('lookup','apply','import','add')),
  source text NOT NULL CHECK (source IN ('Crossref','OpenAlex','Web search (Brave) + AI','Manual')),
  input_type text NOT NULL CHECK (input_type IN ('doi','orcid','openalex_id','name','none')),
  input_value text NOT NULL DEFAULT '' CHECK (length(input_value) <= 300),
  field text NOT NULL DEFAULT '' CHECK (length(field) <= 300),
  value text NOT NULL DEFAULT '' CHECK (length(value) <= 300),
  format text NOT NULL DEFAULT '' CHECK (length(format) <= 60),
  response_bytes integer NOT NULL DEFAULT 0 CHECK (response_bytes >= 0),
  result_count integer NOT NULL DEFAULT 0 CHECK (result_count >= 0),
  source_url text NOT NULL DEFAULT '' CHECK (length(source_url) <= 500),
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','partial','not_found','failed','not_configured'))
);
CREATE INDEX autofill_events_owner ON autofill_events(owner_id, created_at);
