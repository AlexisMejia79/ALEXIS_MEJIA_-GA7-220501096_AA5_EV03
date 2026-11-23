async function recordSyncChange(connection, eventHub, {
  tenantId,
  entityType,
  entityId,
  operation = 'upsert',
  version,
  payload
}) {
  const [result] = await connection.execute(
    `INSERT INTO sync_changes
      (tenant_id, entity_type, entity_id, operation, entity_version, payload)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenantId, entityType, entityId, operation, version, JSON.stringify(payload)]
  );

  return {
    cursor: Number(result.insertId),
    tenantId,
    entityType,
    entityId,
    operation,
    version,
    eventHub
  };
}

function publishSyncChange(change) {
  if (change && change.eventHub) {
    change.eventHub.emit(`change:${change.tenantId}`, {
      cursor: change.cursor,
      entityType: change.entityType,
      entityId: change.entityId,
      operation: change.operation,
      version: change.version
    });
  }
}

module.exports = { recordSyncChange, publishSyncChange };
