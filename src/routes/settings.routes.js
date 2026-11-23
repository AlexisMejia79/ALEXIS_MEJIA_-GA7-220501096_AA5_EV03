const express = require('express');
const { createAuthMiddleware, requireRole } = require('../middleware/auth.middleware');
const validate = require('../utils/validate');
const { z } = require('zod');

const settingsSchema = z.object({
  businessName: z.string().trim().min(2).max(120).optional(),
  lowStockThreshold: z.number().int().min(0).max(100000).optional(),
  currency: z.literal('COP').optional(),
  timeZone: z.literal('America/Bogota').optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'Envía por lo menos un ajuste.'
});

function createSettingsRouter(pool) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);
  const requireAdmin = requireRole('admin');

  router.get('/', authenticate, async (req, res) => {
    const [rows] = await pool.execute(
      'SELECT setting_key, setting_value FROM tenant_settings WHERE tenant_id = ?',
      [req.user.tenantId]
    );
    const settings = {
      businessName: req.user.businessName || null,
      currency: 'COP',
      timeZone: 'America/Bogota',
      lowStockThreshold: 5
    };
    for (const row of rows) {
      settings[row.setting_key] = JSON.parse(row.setting_value);
    }
    const [tenants] = await pool.execute(
      'SELECT name FROM tenants WHERE id = ?',
      [req.user.tenantId]
    );
    settings.businessName = settings.businessName || tenants[0].name;
    res.json({ data: settings });
  });

  router.patch('/', authenticate, requireAdmin, async (req, res) => {
    const updates = validate(settingsSchema, req.body);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      if (updates.businessName) {
        await connection.execute(
          'UPDATE tenants SET name = ? WHERE id = ?',
          [updates.businessName, req.user.tenantId]
        );
      }
      for (const [key, value] of Object.entries(updates)) {
        await connection.execute(
          `INSERT INTO tenant_settings (tenant_id, setting_key, setting_value, updated_by)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
          [req.user.tenantId, key, JSON.stringify(value), req.user.id]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ message: 'Ajustes guardados.', data: updates });
  });

  return router;
}

module.exports = createSettingsRouter;
