const express = require('express');
const AppError = require('../errors/app-error');
const { createAuthMiddleware, requireRole } = require('../middleware/auth.middleware');
const createRateLimit = require('../middleware/rate-limit.middleware');
const validate = require('../utils/validate');
const { hashPassword } = require('../services/password.service');
const { inviteSellerSchema } = require('../schemas/auth.schema');
const { z } = require('zod');

const userIdSchema = z.object({ id: z.coerce.number().int().positive() });
const userUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['admin', 'seller']).optional(),
  active: z.boolean().optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'Envía al menos un campo para actualizar.'
});

function createUserRouter(pool) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);
  const requireAdmin = requireRole('admin');
  const createUserRateLimit = createRateLimit({
    limit: process.env.NODE_ENV === 'production' ? 10 : 60,
    windowMs: 15 * 60 * 1000
  });

  router.get('/', authenticate, requireAdmin, async (req, res) => {
    const [users] = await pool.execute(
      `SELECT id, display_name AS displayName, email, role, is_active AS active,
              created_at AS createdAt
       FROM users WHERE tenant_id = ? ORDER BY display_name`,
      [req.user.tenantId]
    );

    res.json({ data: users });
  });

  router.post('/', authenticate, requireAdmin, createUserRateLimit, async (req, res) => {
    const input = validate(inviteSellerSchema, req.body);
    const passwordHash = await hashPassword(input.password);
    let result;

    try {
      [result] = await pool.execute(
        `INSERT INTO users (tenant_id, display_name, email, password_hash, role)
         VALUES (?, ?, ?, ?, 'seller')`,
        [req.user.tenantId, input.displayName, input.email, passwordHash]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new AppError(409, 'Ya existe una cuenta con ese correo.');
      }

      throw error;
    }

    res.status(201).json({
      message: 'Perfil de vendedor creado.',
      data: {
        id: result.insertId,
        tenantId: req.user.tenantId,
        displayName: input.displayName,
        email: input.email,
        role: 'seller',
        active: 1
      }
    });
  });

  router.patch('/:id', authenticate, requireAdmin, async (req, res) => {
    const { id } = validate(userIdSchema, req.params);
    const updates = validate(userUpdateSchema, req.body);

    if (id === req.user.id && updates.active === false) {
      throw new AppError(400, 'No puedes desactivar tu propio perfil.');
    }

    if (updates.active === false || (updates.role && updates.role !== 'admin')) {
      const [rows] = await pool.execute(
        `SELECT COUNT(*) AS activeAdmins FROM users
         WHERE tenant_id = ? AND role = 'admin' AND is_active = 1 AND id <> ?`,
        [req.user.tenantId, id]
      );
      const [target] = await pool.execute(
        'SELECT role, is_active FROM users WHERE id = ? AND tenant_id = ?',
        [id, req.user.tenantId]
      );

      if (!target.length) {
        throw new AppError(404, 'No se encontró el perfil.');
      }

      if (target[0].role === 'admin' && target[0].is_active && rows[0].activeAdmins === 0) {
        throw new AppError(409, 'El comercio debe conservar al menos un administrador activo.');
      }
    }

    const columnMap = { displayName: 'display_name', role: 'role', active: 'is_active' };
    const fields = Object.keys(updates);
    const assignments = fields.map((field) => `${columnMap[field]} = ?`).join(', ');
    const values = fields.map((field) => field === 'active'
      ? Number(updates[field])
      : updates[field]);
    const [result] = await pool.execute(
      `UPDATE users SET ${assignments}, token_version = token_version + 1
       WHERE id = ? AND tenant_id = ?`,
      [...values, id, req.user.tenantId]
    );

    if (!result.affectedRows) {
      throw new AppError(404, 'No se encontró el perfil.');
    }

    const [users] = await pool.execute(
      `SELECT id, display_name AS displayName, email, role, is_active AS active
       FROM users WHERE id = ? AND tenant_id = ?`,
      [id, req.user.tenantId]
    );

    res.json({ data: users[0] });
  });

  return router;
}

module.exports = createUserRouter;
