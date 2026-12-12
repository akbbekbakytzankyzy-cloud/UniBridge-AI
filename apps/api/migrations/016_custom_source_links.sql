-- User-approved HTTPS domains for reviewed desktop page captures. These are
-- bookmarks/permissions, not credentials or live platform integrations.
CREATE TABLE source_links (
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hostname text NOT NULL CHECK (length(hostname) BETWEEN 4 AND 253),
  source_url text NOT NULL CHECK (length(source_url) BETWEEN 8 AND 1024),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, hostname)
);

-- Existing codes expire after ten minutes. Codes issued after this migration
-- are bound to the source hostname and cannot be reused on another website.
ALTER TABLE browser_import_tokens ADD COLUMN allowed_host text;
