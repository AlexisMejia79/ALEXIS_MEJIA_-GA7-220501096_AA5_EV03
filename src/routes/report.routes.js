const express = require('express');
const AppError = require('../errors/app-error');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const validate = require('../utils/validate');
const { getBogotaDate } = require('../utils/date');
const { reportQuerySchema } = require('../schemas/sale.schema');
const { z } = require('zod');

const periodSchema = z.object({
  from: z.string().date().optional(),
  to: z.string().date().optional()
}).strict().refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: 'La fecha inicial no puede ser posterior a la fecha final.',
  path: ['from']
});

function addPeriodFilters(query, filters, values) {
  if (query.from) {
    filters.push('s.created_at >= ?');
    values.push(`${query.from} 00:00:00`);
  }
  if (query.to) {
    filters.push('s.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    values.push(query.to);
  }
}

function createReportRouter(pool) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);

  router.get('/daily', authenticate, async (req, res) => {
    const { date } = validate(reportQuerySchema, req.query);
    const reportDate = date || getBogotaDate();
    const filters = ['tenant_id = ?', 'created_at >= ?', 'created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
    const values = [req.user.tenantId, `${reportDate} 00:00:00`, reportDate];
    if (req.user.role !== 'admin') {
      filters.push('user_id = ?');
      values.push(req.user.id);
    }

    const [rows] = await pool.execute(
      `SELECT COUNT(*) AS saleCount, COALESCE(SUM(total), 0) AS total,
              COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total ELSE 0 END), 0) AS cashTotal,
              COALESCE(SUM(CASE WHEN payment_method <> 'cash' THEN total ELSE 0 END), 0) AS digitalTotal
       FROM sales WHERE ${filters.join(' AND ')}`,
      values
    );
    res.json({ data: { date: reportDate, ...rows[0] } });
  });

  router.get('/products', authenticate, async (req, res) => {
    const query = validate(periodSchema, req.query);
    const filters = ['s.tenant_id = ?'];
    const values = [req.user.tenantId];
    addPeriodFilters(query, filters, values);
    if (req.user.role !== 'admin') {
      filters.push('s.user_id = ?');
      values.push(req.user.id);
    }

    const [rows] = await pool.execute(
      `SELECT si.product_id AS productId,
              COALESCE(si.product_name, p.name, 'Producto retirado') AS productName,
              SUM(si.quantity) AS unitsSold,
              SUM(si.line_total) AS revenue,
              SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.unit_cost * si.quantity ELSE 0 END) AS knownCost,
              SUM(CASE WHEN si.unit_cost IS NOT NULL THEN si.quantity ELSE 0 END) AS costedUnits,
              SUM(CASE WHEN si.unit_cost IS NOT NULL
                       THEN si.line_total - si.unit_cost * si.quantity ELSE 0 END) AS knownGrossMargin
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       LEFT JOIN products p ON p.id = si.product_id
       WHERE ${filters.join(' AND ')}
       GROUP BY si.product_id, COALESCE(si.product_name, p.name, 'Producto retirado')
       ORDER BY revenue DESC`,
      values
    );
    res.json({ data: rows, period: { from: query.from || null, to: query.to || null } });
  });

  router.get('/sellers', authenticate, async (req, res) => {
    const query = validate(periodSchema, req.query);
    const [rows] = await pool.execute(
      `SELECT u.id AS sellerId, u.display_name AS sellerName, u.email,
              COALESCE(s.saleCount, 0) AS saleCount, COALESCE(s.revenue, 0) AS revenue,
              COALESCE(s.cashTotal, 0) AS cashTotal, COALESCE(s.digitalTotal, 0) AS digitalTotal,
              COALESCE(i.unitsSold, 0) AS unitsSold,
              COALESCE(i.knownGrossMargin, 0) AS knownGrossMargin
       FROM users u
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS saleCount, SUM(total) AS revenue,
                SUM(CASE WHEN payment_method = 'cash' THEN total ELSE 0 END) AS cashTotal,
                SUM(CASE WHEN payment_method <> 'cash' THEN total ELSE 0 END) AS digitalTotal
         FROM sales WHERE tenant_id = ? ${query.from ? 'AND created_at >= ?' : ''}
           ${query.to ? 'AND created_at < DATE_ADD(?, INTERVAL 1 DAY)' : ''}
         GROUP BY user_id
       ) s ON s.user_id = u.id
       LEFT JOIN (
         SELECT s.user_id, SUM(si.quantity) AS unitsSold,
                SUM(CASE WHEN si.unit_cost IS NOT NULL
                         THEN si.line_total - si.unit_cost * si.quantity ELSE 0 END) AS knownGrossMargin
         FROM sales s JOIN sale_items si ON si.sale_id = s.id
         WHERE s.tenant_id = ? ${query.from ? 'AND s.created_at >= ?' : ''}
           ${query.to ? 'AND s.created_at < DATE_ADD(?, INTERVAL 1 DAY)' : ''}
         GROUP BY s.user_id
       ) i ON i.user_id = u.id
       WHERE u.tenant_id = ? AND u.role = 'seller'
         ${req.user.role !== 'admin' ? 'AND u.id = ?' : ''}
       ORDER BY revenue DESC`,
      [
        req.user.tenantId,
        ...(query.from ? [`${query.from} 00:00:00`] : []),
        ...(query.to ? [query.to] : []),
        req.user.tenantId,
        ...(query.from ? [`${query.from} 00:00:00`] : []),
        ...(query.to ? [query.to] : []),
        req.user.tenantId,
        ...(req.user.role !== 'admin' ? [req.user.id] : [])
      ]
    );
    res.json({ data: rows, period: { from: query.from || null, to: query.to || null } });
  });

  router.get('/sellers/:id', authenticate, async (req, res) => {
    const { id } = validate(z.object({ id: z.coerce.number().int().positive() }), req.params);
    if (req.user.role !== 'admin' && req.user.id !== id) {
      throw new AppError(403, 'Solo puedes consultar tu propio informe.');
    }
    const query = validate(periodSchema, req.query);
    const filters = ['s.tenant_id = ?', 's.user_id = ?'];
    const values = [req.user.tenantId, id];
    addPeriodFilters(query, filters, values);
    const [sales] = await pool.execute(
      `SELECT COUNT(*) AS saleCount, COALESCE(SUM(s.total), 0) AS revenue,
              COALESCE(SUM(CASE WHEN s.payment_method = 'cash' THEN s.total ELSE 0 END), 0) AS cashTotal,
              COALESCE(SUM(CASE WHEN s.payment_method <> 'cash' THEN s.total ELSE 0 END), 0) AS digitalTotal
       FROM sales s WHERE ${filters.join(' AND ')}`,
      values
    );
    const [items] = await pool.execute(
      `SELECT si.product_id AS productId,
              COALESCE(si.product_name, p.name, 'Producto retirado') AS productName,
              SUM(si.quantity) AS unitsSold, SUM(si.line_total) AS revenue,
              SUM(CASE WHEN si.unit_cost IS NOT NULL
                       THEN si.line_total - si.unit_cost * si.quantity ELSE 0 END) AS knownGrossMargin
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       LEFT JOIN products p ON p.id = si.product_id
       WHERE ${filters.join(' AND ')}
       GROUP BY si.product_id, COALESCE(si.product_name, p.name, 'Producto retirado')
       ORDER BY revenue DESC`,
      values
    );
    res.json({
      data: { sellerId: id, summary: sales[0], products: items },
      period: { from: query.from || null, to: query.to || null }
    });
  });

  router.get('/inventory', authenticate, async (req, res) => {
    const query = validate(z.object({
      productId: z.coerce.number().int().positive().optional(),
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).default(0)
    }).strict(), req.query);
    const filters = ['m.tenant_id = ?'];
    const values = [req.user.tenantId];
    if (query.productId) {
      filters.push('m.product_id = ?');
      values.push(query.productId);
    }
    if (query.from) {
      filters.push('m.created_at >= ?');
      values.push(`${query.from} 00:00:00`);
    }
    if (query.to) {
      filters.push('m.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
      values.push(query.to);
    }
    const [rows] = await pool.execute(
      `SELECT m.id, m.product_id AS productId, p.name AS productName,
              m.user_id AS userId, u.display_name AS userName,
              m.quantity_change AS quantityChange, m.movement_type AS movementType,
              m.unit_cost AS unitCost, m.reference_type AS referenceType,
              m.reference_id AS referenceId, m.notes, m.created_at AS createdAt
       FROM inventory_movements m
       JOIN products p ON p.id = m.product_id AND p.tenant_id = m.tenant_id
       LEFT JOIN users u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
       WHERE ${filters.join(' AND ')}
       ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`,
      [...values, query.limit, query.offset]
    );
    res.json({ data: rows, pagination: { limit: query.limit, offset: query.offset } });
  });

  return router;
}

module.exports = createReportRouter;
