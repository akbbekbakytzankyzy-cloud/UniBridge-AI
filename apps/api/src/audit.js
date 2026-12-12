// Journal of changes to a teacher's records: who changed what and when. It keeps
// the action, entity and id only, never record content. Call it after the change
// has been saved; a failed journal write is reported to the caller.

export async function recordAudit(pool, { actorId, action, entity, entityId = "" }) {
  await pool.query(
    "INSERT INTO audit_events(actor_id,action,entity,entity_id) VALUES($1,$2,$3,$4)",
    [actorId, action, entity, String(entityId)],
  );
}

export async function listAudit(pool, actorId, limit = 50) {
  const { rows } = await pool.query(
    "SELECT action,entity,entity_id,created_at FROM audit_events WHERE actor_id=$1 ORDER BY created_at DESC, id DESC LIMIT $2",
    [actorId, limit],
  );
  return rows;
}
