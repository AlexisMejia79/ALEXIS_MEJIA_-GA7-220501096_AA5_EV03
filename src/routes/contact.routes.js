const express = require('express');
const AppError = require('../errors/app-error');
const { createAuthMiddleware, requireRole } = require('../middleware/auth.middleware');
const validate = require('../utils/validate');
const { recordSyncChange, publishSyncChange } = require('../services/sync-change.service');
const {
  createContactSchemas,
  customerFields,
  supplierFields
} = require('../schemas/contact.schema');

const columnNames = {
  name: 'name',
  contactName: 'contact_name',
  email: 'email',
  phone: 'phone',
  taxId: 'tax_id',
  address: 'address',
  notes: 'notes'
};

function createContactRouter(pool, eventHub, entityType) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);
  const requireAdmin = requireRole('admin');
  const table = entityType === 'customer' ? 'customers' : 'suppliers';
  const schemas = createContactSchemas(entityType === 'customer' ? customerFields : supplierFields);
  const selectFields = entityType === 'customer'
    ? `id, sync_id AS syncId, name, email, phone, address, notes,
       version, is_active AS active, created_at AS createdAt, updated_at AS updatedAt`
    : `id, sync_id AS syncId, name, contact_name AS contactName, email, phone,
       tax_id AS taxId, address, notes, version, is_active AS active,
       created_at AS createdAt, updated_at AS updatedAt`;

  router.get('/', authenticate, async (req, res) => {
    const query = validate(schemas.query, req.query);
    const filters = ['tenant_id = ?', 'deleted_at IS NULL'];
    const values = [req.user.tenantId];
    if (query.search) {
      filters.push('(name LIKE ? OR email LIKE ? OR phone LIKE ?)');
      values.push(`%${query.search}%`, `%${query.search}%`, `%${query.search}%`);
    }
    if (query.active) {
      filters.push('is_active = ?');
      values.push(query.active === 'true' ? 1 : 0);
    }
    const [rows] = await pool.execute(
      `SELECT ${selectFields} FROM ${table}
       WHERE ${filters.join(' AND ')} ORDER BY name LIMIT ? OFFSET ?`,
      [...values, query.limit, query.offset]
    );
    res.json({ data: rows, pagination: { limit: query.limit, offset: query.offset } });
  });

  router.post('/', authenticate, requireAdmin, async (req, res) => {
    const input = validate(schemas.create, req.body);
    const fields = Object.keys(input);
    const sqlColumns = fields.map((field) => columnNames[field]);
    const connection = await pool.getConnection();
    let response;
    let change;

    try {
      await connection.beginTransaction();
      const placeholders = fields.map(() => '?');
      const [result] = await connection.execute(
        `INSERT INTO ${table} (tenant_id, sync_id, ${sqlColumns.join(', ')})
         VALUES (?, UUID(), ${placeholders.join(', ')})`,
        [req.user.tenantId, ...fields.map((field) => input[field])]
      );
      const [rows] = await connection.execute(
        `SELECT ${selectFields} FROM ${table}
         WHERE id = ? AND tenant_id = ?`,
        [result.insertId, req.user.tenantId]
      );
      response = rows[0];
      change = await recordSyncChange(connection, eventHub, {
        tenantId: req.user.tenantId,
        entityType,
        entityId: response.syncId,
        version: response.version,
        payload: response
      });
      await connection.commit();
      publishSyncChange(change);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    res.status(201).json({ data: response });
  });

  router.get('/:id', authenticate, async (req, res) => {
    const { id } = validate(schemas.id, req.params);
    const [rows] = await pool.execute(
      `SELECT ${selectFields} FROM ${table}
       WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
      [id, req.user.tenantId]
    );
    if (!rows.length) {
      throw new AppError(404, `No se encontró el ${entityType === 'customer' ? 'cliente' : 'proveedor'}.`);
    }
    res.json({ data: rows[0] });
  });

  router.patch('/:id', authenticate, requireAdmin, async (req, res) => {
    const { id } = validate(schemas.id, req.params);
    const updates = validate(schemas.update, req.body);
    const expectedVersion = updates.version;
    delete updates.version;
    const fields = Object.keys(updates);
    const connection = await pool.getConnection();
    let response;
    let change;

    try {
      await connection.beginTransaction();
      const [currentRows] = await connection.execute(
        `SELECT sync_id, version FROM ${table}
         WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL FOR UPDATE`,
        [id, req.user.tenantId]
      );
      const current = currentRows[0];
      if (!current) {
        throw new AppError(404, `No se encontró el ${entityType === 'customer' ? 'cliente' : 'proveedor'}.`);
      }
      if (expectedVersion !== undefined && expectedVersion !== current.version) {
        throw new AppError(409, 'El registro cambió en otro dispositivo. Revisa y vuelve a aplicar tus cambios.', {
          currentVersion: current.version
        });
      }

      const assignments = fields.map((field) => `${columnNames[field]} = ?`).join(', ');
      await connection.execute(
        `UPDATE ${table} SET ${assignments}, version = version + 1
         WHERE id = ? AND tenant_id = ?`,
        [...fields.map((field) => updates[field]), id, req.user.tenantId]
      );
      const [rows] = await connection.execute(
        `SELECT ${selectFields} FROM ${table} WHERE id = ? AND tenant_id = ?`,
        [id, req.user.tenantId]
      );
      response = rows[0];
      change = await recordSyncChange(connection, eventHub, {
        tenantId: req.user.tenantId,
        entityType,
        entityId: current.sync_id,
        version: response.version,
        payload: response
      });
      await connection.commit();
      publishSyncChange(change);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ data: response });
  });

  router.delete('/:id', authenticate, requireAdmin, async (req, res) => {
    const { id } = validate(schemas.id, req.params);
    const connection = await pool.getConnection();
    let change;
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT sync_id, version FROM ${table}
         WHERE id = ? AND tenant_id = ? AND is_active = 1 AND deleted_at IS NULL FOR UPDATE`,
        [id, req.user.tenantId]
      );
      if (!rows.length) {
        throw new AppError(404, `No se encontró un registro activo de ${entityType === 'customer' ? 'clientes' : 'proveedores'}.`);
      }
      const current = rows[0];
      await connection.execute(
        `UPDATE ${table} SET is_active = 0, deleted_at = UTC_TIMESTAMP(),
         version = version + 1 WHERE id = ? AND tenant_id = ?`,
        [id, req.user.tenantId]
      );
      change = await recordSyncChange(connection, eventHub, {
        tenantId: req.user.tenantId,
        entityType,
        entityId: current.sync_id,
        operation: 'delete',
        version: current.version + 1,
        payload: { syncId: current.sync_id }
      });
      await connection.commit();
      publishSyncChange(change);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.status(204).end();
  });

  return router;
}

module.exports = createContactRouter;
