const express = require('express');
const AppError = require('../errors/app-error');
const { createAuthMiddleware, requireRole } = require('../middleware/auth.middleware');
const validate = require('../utils/validate');
const { recordSyncChange, publishSyncChange } = require('../services/sync-change.service');
const {
  createProductSchema,
  updateProductSchema,
  productIdSchema,
  listProductsQuerySchema
} = require('../schemas/product.schema');

const productColumns = `
  id, sync_id AS syncId, name, description, price, cost, stock, unit,
  supplier_id AS supplierId, image_url AS imageUrl,
  image_attribution AS imageAttribution, version, is_active AS active,
  created_at AS createdAt, updated_at AS updatedAt`;

async function getProduct(connection, tenantId, id) {
  const [rows] = await connection.execute(
    `SELECT ${productColumns} FROM products
     WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    [id, tenantId]
  );
  return rows[0];
}

function createProductRouter(pool, eventHub) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);
  const requireAdmin = requireRole('admin');

  router.get('/', authenticate, async (req, res) => {
    const query = validate(listProductsQuerySchema, req.query);
    const filters = ['tenant_id = ?', 'deleted_at IS NULL'];
    const values = [req.user.tenantId];

    if (query.search) {
      filters.push('(name LIKE ? OR description LIKE ?)');
      values.push(`%${query.search}%`, `%${query.search}%`);
    }

    if (query.active) {
      filters.push('is_active = ?');
      values.push(query.active === 'true' ? 1 : 0);
    }

    const [products] = await pool.execute(
      `SELECT ${productColumns} FROM products
       WHERE ${filters.join(' AND ')} ORDER BY name LIMIT ? OFFSET ?`,
      [...values, query.limit, query.offset]
    );

    res.json({ data: products, pagination: { limit: query.limit, offset: query.offset } });
  });

  router.post('/', authenticate, requireAdmin, async (req, res) => {
    const product = validate(createProductSchema, req.body);
    const connection = await pool.getConnection();
    let response;
    let change;

    try {
      await connection.beginTransaction();

      if (product.supplierId) {
        const [suppliers] = await connection.execute(
          `SELECT id FROM suppliers
           WHERE id = ? AND tenant_id = ? AND is_active = 1 AND deleted_at IS NULL`,
          [product.supplierId, req.user.tenantId]
        );
        if (!suppliers.length) {
          throw new AppError(400, 'El proveedor no existe o no está activo en este comercio.');
        }
      }

      const [result] = await connection.execute(
        `INSERT INTO products
          (tenant_id, sync_id, name, description, price, cost, stock, unit,
           supplier_id, image_url, image_attribution)
         VALUES (?, UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.tenantId, product.name, product.description ?? null, product.price,
          product.cost ?? null, product.stock, product.unit, product.supplierId ?? null,
          product.imageUrl ?? null, product.imageAttribution ?? null
        ]
      );

      if (product.stock > 0) {
        await connection.execute(
          `INSERT INTO inventory_movements
            (tenant_id, product_id, user_id, quantity_change, movement_type, notes)
           VALUES (?, ?, ?, ?, 'restock', 'Existencia inicial del producto.')`,
          [req.user.tenantId, result.insertId, req.user.id, product.stock]
        );
      }

      response = await getProduct(connection, req.user.tenantId, result.insertId);
      change = await recordSyncChange(connection, eventHub, {
        tenantId: req.user.tenantId,
        entityType: 'product',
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
    const { id } = validate(productIdSchema, req.params);
    const product = await getProduct(pool, req.user.tenantId, id);

    if (!product) {
      throw new AppError(404, 'No se encontró el producto.');
    }

    res.json({ data: product });
  });

  router.patch('/:id', authenticate, requireAdmin, async (req, res) => {
    const { id } = validate(productIdSchema, req.params);
    const updates = validate(updateProductSchema, req.body);
    const expectedVersion = updates.version;
    delete updates.version;
    if (!Object.keys(updates).length) {
      throw new AppError(400, 'Envía por lo menos un campo para actualizar.');
    }

    const connection = await pool.getConnection();
    let response;
    let change;

    try {
      await connection.beginTransaction();
      const [currentRows] = await connection.execute(
        `SELECT id, sync_id, version, stock, supplier_id
         FROM products WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL FOR UPDATE`,
        [id, req.user.tenantId]
      );
      const current = currentRows[0];
      if (!current) {
        throw new AppError(404, 'No se encontró el producto.');
      }
      if (expectedVersion !== undefined && expectedVersion !== current.version) {
        throw new AppError(409, 'El producto cambió en otro dispositivo. Revisa y vuelve a aplicar tus cambios.', {
          currentVersion: current.version
        });
      }
      if (updates.supplierId) {
        const [suppliers] = await connection.execute(
          `SELECT id FROM suppliers
           WHERE id = ? AND tenant_id = ? AND is_active = 1 AND deleted_at IS NULL`,
          [updates.supplierId, req.user.tenantId]
        );
        if (!suppliers.length) {
          throw new AppError(400, 'El proveedor no existe o no está activo en este comercio.');
        }
      }

      const columns = {
        name: 'name',
        description: 'description',
        price: 'price',
        cost: 'cost',
        stock: 'stock',
        unit: 'unit',
        supplierId: 'supplier_id',
        imageUrl: 'image_url',
        imageAttribution: 'image_attribution'
      };
      const fields = Object.keys(updates);
      const assignments = fields.map((field) => `${columns[field]} = ?`).join(', ');
      await connection.execute(
        `UPDATE products SET ${assignments}, version = version + 1
         WHERE id = ? AND tenant_id = ?`,
        [...fields.map((field) => updates[field]), id, req.user.tenantId]
      );

      if (updates.stock !== undefined && updates.stock !== current.stock) {
        const difference = updates.stock - current.stock;
        await connection.execute(
          `INSERT INTO inventory_movements
            (tenant_id, product_id, user_id, quantity_change, movement_type, notes)
           VALUES (?, ?, ?, ?, 'adjustment', 'Ajuste manual de inventario.')`,
          [req.user.tenantId, id, req.user.id, difference]
        );
      }

      response = await getProduct(connection, req.user.tenantId, id);
      change = await recordSyncChange(connection, eventHub, {
        tenantId: req.user.tenantId,
        entityType: 'product',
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
    const { id } = validate(productIdSchema, req.params);
    const connection = await pool.getConnection();
    let change;

    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT sync_id, version FROM products
         WHERE id = ? AND tenant_id = ? AND is_active = 1 AND deleted_at IS NULL FOR UPDATE`,
        [id, req.user.tenantId]
      );
      if (!rows.length) {
        throw new AppError(404, 'No se encontró un producto activo con ese ID.');
      }

      const product = rows[0];
      await connection.execute(
        `UPDATE products SET is_active = 0, deleted_at = UTC_TIMESTAMP(), version = version + 1
         WHERE id = ? AND tenant_id = ?`,
        [id, req.user.tenantId]
      );
      change = await recordSyncChange(connection, eventHub, {
        tenantId: req.user.tenantId,
        entityType: 'product',
        entityId: product.sync_id,
        operation: 'delete',
        version: product.version + 1,
        payload: { syncId: product.sync_id }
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

module.exports = createProductRouter;
