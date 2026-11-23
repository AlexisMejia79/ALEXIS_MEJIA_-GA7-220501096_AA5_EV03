const express = require('express');
const AppError = require('../errors/app-error');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const validate = require('../utils/validate');
const { createSale } = require('../services/sale.service');
const {
  createSaleSchema,
  saleIdSchema,
  listSalesQuerySchema
} = require('../schemas/sale.schema');

function createSaleRouter(pool, eventHub) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);

  router.get('/', authenticate, async (req, res) => {
    const query = validate(listSalesQuerySchema, req.query);
    const filters = ['tenant_id = ?'];
    const values = [req.user.tenantId];
    if (req.user.role !== 'admin') {
      filters.push('user_id = ?');
      values.push(req.user.id);
    }
    if (query.from) {
      filters.push('created_at >= ?');
      values.push(`${query.from} 00:00:00`);
    }
    if (query.to) {
      filters.push('created_at < DATE_ADD(?, INTERVAL 1 DAY)');
      values.push(query.to);
    }
    const [sales] = await pool.execute(
      `SELECT id, sync_id AS syncId, customer_id AS customerId, user_id AS sellerId,
              total, payment_method AS paymentMethod, created_at AS createdAt
       FROM sales WHERE ${filters.join(' AND ')}
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...values, query.limit, query.offset]
    );
    res.json({ data: sales, pagination: { limit: query.limit, offset: query.offset } });
  });

  router.post('/', authenticate, async (req, res) => {
    const input = validate(createSaleSchema, req.body);
    const sale = await createSale(pool, {
      ...input,
      tenantId: req.user.tenantId,
      userId: req.user.id,
      idempotencyKey: input.syncId || null,
      eventHub
    });
    res.status(201).json({ data: sale });
  });

  router.get('/:id', authenticate, async (req, res) => {
    const { id } = validate(saleIdSchema, req.params);
    const filters = ['id = ?', 'tenant_id = ?'];
    const values = [id, req.user.tenantId];
    if (req.user.role !== 'admin') {
      filters.push('user_id = ?');
      values.push(req.user.id);
    }
    const [sales] = await pool.execute(
      `SELECT id, sync_id AS syncId, customer_id AS customerId, user_id AS sellerId,
              total, payment_method AS paymentMethod, created_at AS createdAt
       FROM sales WHERE ${filters.join(' AND ')}`,
      values
    );
    if (!sales.length) {
      throw new AppError(404, 'No se encontró la venta.');
    }
    const [items] = await pool.execute(
      `SELECT si.product_id AS productId,
              COALESCE(si.product_name, p.name) AS productName, si.quantity,
              si.unit_price AS unitPrice, si.unit_cost AS unitCost, si.line_total AS lineTotal
       FROM sale_items si JOIN products p ON p.id = si.product_id
       WHERE si.sale_id = ? ORDER BY si.id`,
      [id]
    );
    res.json({ data: { ...sales[0], items } });
  });

  return router;
}

module.exports = createSaleRouter;
