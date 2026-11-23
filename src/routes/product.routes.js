const express = require('express');
const AppError = require('../errors/app-error');
const validate = require('../utils/validate');
const {
  createProductSchema,
  updateProductSchema,
  productIdSchema,
  listProductsQuerySchema
} = require('../schemas/product.schema');

function createProductRouter(pool) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const query = validate(listProductsQuerySchema, req.query);
    const filters = [];
    const values = [];

    if (query.search) {
      filters.push('(name LIKE ? OR description LIKE ?)');
      values.push(`%${query.search}%`, `%${query.search}%`);
    }

    if (query.active) {
      filters.push('is_active = ?');
      values.push(query.active === 'true' ? 1 : 0);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const [products] = await pool.execute(
      `SELECT id, name, description, price, stock, unit, is_active AS active,
              created_at AS createdAt, updated_at AS updatedAt
       FROM products ${where} ORDER BY name LIMIT ? OFFSET ?`,
      [...values, query.limit, query.offset]
    );

    res.json({ data: products, pagination: { limit: query.limit, offset: query.offset } });
  });

  router.post('/', async (req, res) => {
    const product = validate(createProductSchema, req.body);
    const [result] = await pool.execute(
      `INSERT INTO products (name, description, price, stock, unit)
       VALUES (?, ?, ?, ?, ?)`,
      [product.name, product.description ?? null, product.price, product.stock, product.unit]
    );
    const [rows] = await pool.execute(
      `SELECT id, name, description, price, stock, unit, is_active AS active,
              created_at AS createdAt, updated_at AS updatedAt
       FROM products WHERE id = ?`,
      [result.insertId]
    );

    res.status(201).json({ data: rows[0] });
  });

  router.get('/:id', async (req, res) => {
    const { id } = validate(productIdSchema, req.params);
    const [rows] = await pool.execute(
      `SELECT id, name, description, price, stock, unit, is_active AS active,
              created_at AS createdAt, updated_at AS updatedAt
       FROM products WHERE id = ?`,
      [id]
    );

    if (!rows.length) {
      throw new AppError(404, 'No se encontró el producto.');
    }

    res.json({ data: rows[0] });
  });

  router.patch('/:id', async (req, res) => {
    const { id } = validate(productIdSchema, req.params);
    const updates = validate(updateProductSchema, req.body);
    const columns = {
      name: 'name',
      description: 'description',
      price: 'price',
      stock: 'stock',
      unit: 'unit'
    };
    const fields = Object.keys(updates);
    const assignments = fields.map((field) => `${columns[field]} = ?`).join(', ');
    const [result] = await pool.execute(
      `UPDATE products SET ${assignments} WHERE id = ?`,
      [...fields.map((field) => updates[field]), id]
    );

    if (!result.affectedRows) {
      throw new AppError(404, 'No se encontró el producto.');
    }

    const [rows] = await pool.execute(
      `SELECT id, name, description, price, stock, unit, is_active AS active,
              created_at AS createdAt, updated_at AS updatedAt
       FROM products WHERE id = ?`,
      [id]
    );

    res.json({ data: rows[0] });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = validate(productIdSchema, req.params);
    // Se conserva el producto para no perder el historial de ventas.
    const [result] = await pool.execute(
      'UPDATE products SET is_active = 0 WHERE id = ? AND is_active = 1',
      [id]
    );

    if (!result.affectedRows) {
      throw new AppError(404, 'No se encontró un producto activo con ese ID.');
    }

    res.status(204).end();
  });

  return router;
}

module.exports = createProductRouter;
