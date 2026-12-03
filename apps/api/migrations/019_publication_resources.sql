CREATE TABLE publication_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_id uuid NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pdf','link')),
  filename text NOT NULL DEFAULT '',
  url text,
  data bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(publication_id,kind),
  CHECK ((kind='pdf' AND data IS NOT NULL AND octet_length(data)<=5242880 AND url IS NULL)
      OR (kind='link' AND url IS NOT NULL AND data IS NULL))
);
