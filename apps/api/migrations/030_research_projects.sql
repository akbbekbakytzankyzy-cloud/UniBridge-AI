-- Linked entities: research projects and grants, connected to the owner's own
-- publications. Other faculty never see these links (see research.js).
CREATE TABLE research_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  role text NOT NULL DEFAULT '' CHECK (char_length(role) <= 120),
  funder text NOT NULL DEFAULT '' CHECK (char_length(funder) <= 200),
  start_year integer CHECK (start_year BETWEEN 1800 AND 2200),
  end_year integer CHECK (end_year BETWEEN 1800 AND 2200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX research_projects_owner ON research_projects(owner_id);

CREATE TABLE project_publications (
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  publication_id uuid NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, publication_id)
);
CREATE INDEX project_publications_owner ON project_publications(owner_id);
