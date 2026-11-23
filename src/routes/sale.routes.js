const express = require('express');
const AppError = require('../errors/app-error');
const validate = require('../utils/validate');
const { createSale } = require('../services/sale.service');
const {
  createSaleSchema,
  saleIdSchema,
  listSalesQuerySchema,
  reportQuerySchema
} = require('../schemas/sale.schema');

function createSaleRouter(pool) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const query = validate(listSalesQuerySchema, req.query);
    const filters = [];
    const values = [];

    if (query.from) {
      filters.push('created_at >= ?');
      values.push(`${query.from} 00:00:00`);
    }

    if (query.to) {
      filters.push('created_at < DATE_ADD(?, INTERVAL 1 DAY)');
      values.push(query.to);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const [sales] = await pool.execute(
      `SELECT id, total, payment_method AS paymentMethod, created_at AS createdAt
       FROM sales ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...values, query.limit, query.offset]
    );

    res.json({ data: sales, pagination: { limit: query.limit, offset: query.offset } });
  });

  router.post('/', async (req, res) => {
    const saleRequest = validate(createSaleSchema, req.body);
    const sale = await createSale(pool, saleRequest);
    res.status(201).json({ data: sale });
  });

  router.get('/:id', async (req, res) => {
    const { id } = validate(saleIdSchema, req.params);
    const [sales] = await pool.execute(
      `SELECT id, total, payment_method AS paymentMethod, created_at AS createdAt
       FROM sales WHERE id = ?`,
      [id]
    );

    if (!sales.length) {
      throw new AppError(404, 'No se encontró la venta.');
    }

    const [items] = await pool.execute(
      `SELECT si.product_id AS productId, p.name AS productName, si.quantity,
              si.unit_price AS unitPrice, si.line_total AS lineTotal
       FROM sale_items si JOIN products p ON p.id = si.product_id
       WHERE si.sale_id = ? ORDER BY si.id`,
      [id]
    );

    res.json({ data: { ...sales[0], items } });
  });

  return router;
}

module.exports = createSaleRouter;
