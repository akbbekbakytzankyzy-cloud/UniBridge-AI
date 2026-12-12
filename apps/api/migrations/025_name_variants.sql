-- Spellings of the teacher's name (Latin, Cyrillic, transliterations) kept on the
-- profile. Owner-scoped; each teacher owns their own list.
CREATE TABLE faculty_name_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  variant text NOT NULL CHECK (length(btrim(variant)) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, variant)
);
CREATE INDEX faculty_name_variants_owner ON faculty_name_variants(owner_id);
