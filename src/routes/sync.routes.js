const express = require('express');
const { createHash } = require('node:crypto');
const { z } = require('zod');
const AppError = require('../errors/app-error');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const validate = require('../utils/validate');
const {
  createProductSchema,
  updateProductSchema
} = require('../schemas/product.schema');
const { createSaleSchema } = require('../schemas/sale.schema');
const {
  createContactSchemas,
  customerFields,
  supplierFields
} = require('../schemas/contact.schema');
const { createSale } = require('../services/sale.service');
const { recordSyncChange, publishSyncChange } = require('../services/sync-change.service');

const operationSchema = z.object({
  idempotencyKey: z.string().uuid(),
  entityType: z.enum(['product', 'customer', 'supplier', 'sale']),
  operation: z.enum(['upsert', 'delete', 'create']),
  entityId: z.string().uuid(),
  baseVersion: z.number().int().min(0).default(0),
  data: z.record(z.string(), z.unknown()).default({})
}).strict();

const batchSchema = z.object({
  operations: z.array(operationSchema).min(1).max(50)
}).strict();

const entityConfig = {
  product: {
    table: 'products',
    fields: {
      name: 'name', description: 'description', price: 'price', cost: 'cost',
      stock: 'stock', unit: 'unit', supplierId: 'supplier_id',
      imageUrl: 'image_url', imageAttribution: 'image_attribution'
    },
    createSchema: createProductSchema,
    updateSchema: updateProductSchema,
    select: `id, sync_id AS syncId, name, description, price, cost, stock, unit,
      supplier_id AS supplierId, image_url AS imageUrl,
      image_attribution AS imageAttribution, version, is_active AS active`
  },
  customer: {
    table: 'customers',
    fields: { name: 'name', email: 'email', phone: 'phone', address: 'address', notes: 'notes' },
    ...createContactSchemas(customerFields),
    select: `id, sync_id AS syncId, name, email, phone, address, notes,
      version, is_active AS active`
  },
  supplier: {
    table: 'suppliers',
    fields: {
      name: 'name', contactName: 'contact_name', email: 'email', phone: 'phone',
      taxId: 'tax_id', address: 'address', notes: 'notes'
    },
    ...createContactSchemas(supplierFields),
    select: `id, sync_id AS syncId, name, contact_name AS contactName, email, phone,
      tax_id AS taxId, address, notes, version, is_active AS active`
  }
};

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.keys(value).sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function requestHash(value) {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function parseEntityData(config, operation) {
  const isCreate = operation.baseVersion === 0;
  const schema = isCreate ? config.createSchema : config.updateSchema;
  if (!schema) {
    throw new AppError(400, 'Este tipo de registro no se puede sincronizar.');
  }
  return validate(schema, operation.data);
}

async function saveIdempotentResult(connection, tenantId, operation, hash, response) {
  await connection.execute(
    `INSERT INTO sync_operations (tenant_id, idempotency_key, request_hash, response_json)
     VALUES (?, ?, ?, ?)`,
    [tenantId, operation.idempotencyKey, hash, JSON.stringify(response)]
  );
}

async function processEntityOperation(pool, eventHub, user, operation) {
  if (operation.entityType !== 'sale' && user.role !== 'admin') {
    return {
      status: 'invalid',
      entityType: operation.entityType,
      entityId: operation.entityId,
      message: 'Solo un administrador puede sincronizar cambios de productos, clientes o proveedores.'
    };
  }

  if (operation.entityType === 'sale') {
    if (operation.operation !== 'create' || operation.baseVersion !== 0) {
      return { status: 'invalid', message: 'Una venta solo admite la operación create.' };
    }
    const saleData = validate(createSaleSchema, operation.data);
    const sale = await createSale(pool, {
      ...saleData,
      tenantId: user.tenantId,
      userId: user.id,
      syncId: operation.entityId,
      idempotencyKey: operation.idempotencyKey,
      eventHub
    });
    return { status: 'applied', entityType: 'sale', entityId: operation.entityId, data: sale };
  }

  if (operation.operation === 'create') {
    return { status: 'invalid', message: 'Usa upsert o delete para este registro.' };
  }
  const config = entityConfig[operation.entityType];
  const input = operation.operation === 'upsert'
    ? parseEntityData(config, operation)
    : {};
  const fields = Object.keys(input).filter((field) => field !== 'version');
  delete input.version;
  const hash = requestHash(operation);
  const connection = await pool.getConnection();
  let response;
  let change;

  try {
    await connection.beginTransaction();
    const [existingOperations] = await connection.execute(
      `SELECT request_hash, response_json FROM sync_operations
       WHERE tenant_id = ? AND idempotency_key = ? FOR UPDATE`,
      [user.tenantId, operation.idempotencyKey]
    );
    if (existingOperations.length) {
      if (existingOperations[0].request_hash !== hash) {
        throw new AppError(409, 'La clave de sincronización ya se usó con otros datos.');
      }
      await connection.commit();
      return { ...JSON.parse(existingOperations[0].response_json), replayed: true };
    }

    const [rows] = await connection.execute(
      `SELECT sync_id, version, ${operation.entityType === 'product' ? 'stock' : 'NULL AS stock'}
       FROM ${config.table}
       WHERE tenant_id = ? AND sync_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [user.tenantId, operation.entityId]
    );
    const current = rows[0];
    if ((!current && operation.baseVersion !== 0) ||
        (current && operation.baseVersion !== current.version)) {
      response = {
        status: 'conflict',
        entityType: operation.entityType,
        entityId: operation.entityId,
        baseVersion: operation.baseVersion,
        currentVersion: current ? current.version : null,
        message: 'El registro cambió o fue eliminado en el servidor. Revisa antes de volver a sincronizar.'
      };
    } else if (operation.operation === 'delete' && !current) {
      response = {
        status: 'conflict',
        entityType: operation.entityType,
        entityId: operation.entityId,
        baseVersion: operation.baseVersion,
        currentVersion: null,
        message: 'El registro ya no existe en el servidor.'
      };
    } else if (operation.operation === 'delete') {
      const nextVersion = current.version + 1;
      await connection.execute(
        `UPDATE ${config.table}
         SET is_active = 0, deleted_at = UTC_TIMESTAMP(), version = version + 1
         WHERE tenant_id = ? AND sync_id = ?`,
        [user.tenantId, operation.entityId]
      );
      change = await recordSyncChange(connection, eventHub, {
        tenantId: user.tenantId,
        entityType: operation.entityType,
        entityId: operation.entityId,
        operation: 'delete',
        version: nextVersion,
        payload: { syncId: operation.entityId }
      });
      response = {
        status: 'applied',
        entityType: operation.entityType,
        entityId: operation.entityId,
        version: nextVersion
      };
    } else {
      if (operation.entityType === 'product' && input.supplierId) {
        const [suppliers] = await connection.execute(
          `SELECT id FROM suppliers
           WHERE id = ? AND tenant_id = ? AND is_active = 1 AND deleted_at IS NULL`,
          [input.supplierId, user.tenantId]
        );
        if (!suppliers.length) {
          throw new AppError(400, 'El proveedor no existe o no está activo en este comercio.');
        }
      }

      if (!current) {
        const columns = fields.map((field) => config.fields[field]);
        const placeholders = fields.map(() => '?');
        await connection.execute(
          `INSERT INTO ${config.table} (tenant_id, sync_id, ${columns.join(', ')})
           VALUES (?, ?, ${placeholders.join(', ')})`,
          [user.tenantId, operation.entityId, ...fields.map((field) => input[field])]
        );
        const [created] = await connection.execute(
          `SELECT ${config.select} FROM ${config.table}
           WHERE tenant_id = ? AND sync_id = ?`,
          [user.tenantId, operation.entityId]
        );
        response = {
          status: 'applied',
          entityType: operation.entityType,
          entityId: operation.entityId,
          version: created[0].version,
          data: created[0]
        };
        if (operation.entityType === 'product' && input.stock > 0) {
          await connection.execute(
            `INSERT INTO inventory_movements
              (tenant_id, product_id, user_id, quantity_change, movement_type, notes)
             VALUES (?, ?, ?, ?, 'restock', 'Existencia inicial sincronizada.')`,
            [user.tenantId, created[0].id, user.id, input.stock]
          );
        }
      } else {
        const assignments = fields.map((field) => `${config.fields[field]} = ?`).join(', ');
        if (!fields.length) {
          throw new AppError(400, 'Envía por lo menos un campo para actualizar.');
        }
        await connection.execute(
          `UPDATE ${config.table} SET ${assignments}, version = version + 1
           WHERE tenant_id = ? AND sync_id = ?`,
          [...fields.map((field) => input[field]), user.tenantId, operation.entityId]
        );
        const [updated] = await connection.execute(
          `SELECT ${config.select} FROM ${config.table}
           WHERE tenant_id = ? AND sync_id = ?`,
          [user.tenantId, operation.entityId]
        );
        response = {
          status: 'applied',
          entityType: operation.entityType,
          entityId: operation.entityId,
          version: updated[0].version,
          data: updated[0]
        };
        if (operation.entityType === 'product' &&
            input.stock !== undefined && input.stock !== current.stock) {
          await connection.execute(
            `INSERT INTO inventory_movements
              (tenant_id, product_id, user_id, quantity_change, movement_type, notes)
             VALUES (?, ?, ?, ?, 'adjustment', 'Ajuste de inventario sincronizado.')`,
            [user.tenantId, updated[0].id, user.id, input.stock - current.stock]
          );
        }
      }
      change = await recordSyncChange(connection, eventHub, {
        tenantId: user.tenantId,
        entityType: operation.entityType,
        entityId: operation.entityId,
        version: response.version,
        payload: response.data
      });
    }

    await saveIdempotentResult(connection, user.tenantId, operation, hash, response);
    await connection.commit();
    publishSyncChange(change);
    return response;
  } catch (error) {
    await connection.rollback();
    if (['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
      const [savedOperations] = await pool.execute(
        `SELECT request_hash, response_json FROM sync_operations
         WHERE tenant_id = ? AND idempotency_key = ?`,
        [user.tenantId, operation.idempotencyKey]
      );
      if (savedOperations.length) {
        if (savedOperations[0].request_hash !== hash) {
          throw new AppError(409, 'La clave de sincronización ya se usó con otros datos.');
        }
        return { ...JSON.parse(savedOperations[0].response_json), replayed: true };
      }

      const [currentRows] = await pool.execute(
        `SELECT version FROM ${config.table}
         WHERE tenant_id = ? AND sync_id = ? AND deleted_at IS NULL`,
        [user.tenantId, operation.entityId]
      );
      if (currentRows.length) {
        return {
          status: 'conflict',
          entityType: operation.entityType,
          entityId: operation.entityId,
          baseVersion: operation.baseVersion,
          currentVersion: currentRows[0].version,
          message: 'El registro cambió en otro dispositivo. Revisa antes de volver a sincronizar.'
        };
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}

function createSyncRouter(pool, eventHub) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);

  router.get('/changes', authenticate, async (req, res) => {
    const query = validate(z.object({
      cursor: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
      limit: z.coerce.number().int().min(1).max(500).default(100)
    }).strict(), req.query);
    const [rows] = await pool.execute(
      `SELECT sequence_id AS \`cursor\`, entity_type AS entityType,
              entity_id AS entityId, operation, entity_version AS version,
              payload, created_at AS createdAt
       FROM sync_changes WHERE tenant_id = ? AND sequence_id > ?
       ORDER BY sequence_id LIMIT ?`,
      [req.user.tenantId, query.cursor, query.limit]
    );
    const changes = rows.map((row) => ({
      ...row,
      cursor: Number(row.cursor),
      payload: JSON.parse(row.payload)
    }));
    const nextCursor = changes.length ? changes[changes.length - 1].cursor : query.cursor;
    res.set('X-Sync-Cursor', String(nextCursor));
    res.json({ data: changes, nextCursor, hasMore: changes.length === query.limit });
  });

  router.get('/events', authenticate, (req, res) => {
    if (!eventHub) {
      throw new AppError(503, 'Las notificaciones en tiempo real no están disponibles.');
    }
    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    });
    res.flushHeaders();
    const eventName = `change:${req.user.tenantId}`;
    const send = (change) => {
      res.write(`id: ${change.cursor}\nevent: change\ndata: ${JSON.stringify(change)}\n\n`);
    };
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
    eventHub.on(eventName, send);
    res.write(`event: ready\ndata: ${JSON.stringify({ tenantId: req.user.tenantId })}\n\n`);
    res.on('close', () => {
      clearInterval(heartbeat);
      eventHub.off(eventName, send);
    });
  });

  router.post('/operations', authenticate, async (req, res) => {
    const { operations } = validate(batchSchema, req.body);
    const results = [];
    for (const operation of operations) {
      try {
        results.push(await processEntityOperation(pool, eventHub, req.user, operation));
      } catch (error) {
        if (error instanceof AppError) {
          results.push({
            status: error.statusCode === 409 ? 'conflict' : 'invalid',
            entityType: operation.entityType,
            entityId: operation.entityId,
            message: error.message,
            ...(error.details ? { details: error.details } : {})
          });
        } else {
          throw error;
        }
      }
    }
    res.json({
      data: results,
      summary: {
        applied: results.filter((result) => result.status === 'applied').length,
        conflicts: results.filter((result) => result.status === 'conflict').length,
        invalid: results.filter((result) => result.status === 'invalid').length
      }
    });
  });

  return router;
}

module.exports = createSyncRouter;
