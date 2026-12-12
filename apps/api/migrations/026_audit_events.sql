-- Journal of changes to a teacher's records: who did what and when. Rows keep no
-- record content, only the action, the entity and its id. A deleted account keeps
-- its rows with actor_id cleared, so the trail of shared records is not lost.
CREATE TABLE audit_events (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 60),
  entity text NOT NULL CHECK (length(entity) BETWEEN 1 AND 60),
  entity_id text NOT NULL DEFAULT '' CHECK (length(entity_id) <= 80),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_actor ON audit_events(actor_id, created_at DESC);
