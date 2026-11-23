const express = require('express');
const { randomUUID } = require('node:crypto');
const AppError = require('../errors/app-error');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const createRateLimit = require('../middleware/rate-limit.middleware');
const validate = require('../utils/validate');
const { hashPassword, verifyPassword } = require('../services/password.service');
const {
  accessTokenLifetimeSeconds,
  signAccessToken,
  createRefreshToken,
  hashRefreshToken
} = require('../services/token.service');
const {
  registerSchema,
  loginSchema,
  refreshSchema,
  changePasswordSchema
} = require('../schemas/auth.schema');

function publicUser(user) {
  return {
    id: Number(user.id),
    tenantId: Number(user.tenant_id),
    displayName: user.display_name,
    email: user.email,
    role: user.role
  };
}

function tokenResponse(user, sessionId, refreshToken) {
  return {
    accessToken: signAccessToken(user, sessionId),
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: accessTokenLifetimeSeconds
  };
}

function createAuthRouter(pool) {
  const router = express.Router();
  const authenticate = createAuthMiddleware(pool);
  const isProduction = process.env.NODE_ENV === 'production';
  const loginRateLimit = createRateLimit({
    limit: isProduction ? 8 : 60,
    windowMs: 15 * 60 * 1000
  });
  const registrationRateLimit = createRateLimit({
    limit: isProduction ? 5 : 30,
    windowMs: 60 * 60 * 1000
  });

  router.post('/register', registrationRateLimit, async (req, res) => {
    const input = validate(registerSchema, req.body);
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      const [legacyTenants] = await connection.execute(
        'SELECT id FROM tenants WHERE id = 1 FOR UPDATE'
      );

      if (!legacyTenants.length) {
        throw new AppError(503, 'La base no está preparada. Ejecuta las migraciones.');
      }

      const [existingUsers] = await connection.execute(
        'SELECT id FROM users WHERE tenant_id = 1 LIMIT 1'
      );
      let tenantId = 1;

      if (existingUsers.length) {
        const [tenantResult] = await connection.execute(
          'INSERT INTO tenants (name) VALUES (?)',
          [input.businessName]
        );
        tenantId = tenantResult.insertId;
      } else {
        await connection.execute(
          'UPDATE tenants SET name = ? WHERE id = 1',
          [input.businessName]
        );
      }

      const passwordHash = await hashPassword(input.password);
      const [userResult] = await connection.execute(
        `INSERT INTO users (tenant_id, display_name, email, password_hash, role)
         VALUES (?, ?, ?, ?, 'admin')`,
        [tenantId, input.displayName, input.email, passwordHash]
      );
      const [users] = await connection.execute(
        `SELECT id, tenant_id, display_name, email, role, token_version
         FROM users WHERE id = ?`,
        [userResult.insertId]
      );

      await connection.commit();
      res.status(201).json({
        message: 'Registro exitoso. Ya puedes iniciar sesión.',
        data: publicUser(users[0])
      });
    } catch (error) {
      await connection.rollback();

      if (error.code === 'ER_DUP_ENTRY') {
        throw new AppError(409, 'Ya existe una cuenta con ese correo. Inicia sesión.');
      }

      throw error;
    } finally {
      connection.release();
    }
  });

  router.post('/login', loginRateLimit, async (req, res) => {
    const input = validate(loginSchema, req.body);
    const [users] = await pool.execute(
      `SELECT id, tenant_id, display_name, email, password_hash, role, token_version
       FROM users WHERE email = ? AND is_active = 1`,
      [input.email]
    );

    if (!users.length || !(await verifyPassword(input.password, users[0].password_hash))) {
      throw new AppError(401, 'El correo o la contraseña no son correctos.');
    }

    const user = users[0];
    const sessionId = randomUUID();
    const refreshToken = createRefreshToken();

    await pool.execute(
      `INSERT INTO refresh_sessions (id, tenant_id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))`,
      [sessionId, user.tenant_id, user.id, hashRefreshToken(refreshToken)]
    );

    res.json({
      message: 'Sesión iniciada correctamente.',
      data: {
        user: publicUser(user),
        ...tokenResponse(user, sessionId, refreshToken)
      }
    });
  });

  router.post('/refresh', loginRateLimit, async (req, res) => {
    const { refreshToken: previousRefreshToken } = validate(refreshSchema, req.body);
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();
      const [sessions] = await connection.execute(
        `SELECT rs.id AS sessionId, rs.tenant_id, rs.user_id,
                u.id, u.display_name, u.email, u.role, u.token_version
         FROM refresh_sessions rs
         JOIN users u ON u.id = rs.user_id AND u.tenant_id = rs.tenant_id
         WHERE rs.token_hash = ? AND rs.revoked_at IS NULL
           AND rs.expires_at > UTC_TIMESTAMP() AND u.is_active = 1
         FOR UPDATE`,
        [hashRefreshToken(previousRefreshToken)]
      );

      if (!sessions.length) {
        throw new AppError(401, 'La sesión venció. Inicia sesión de nuevo.');
      }

      const session = sessions[0];
      await connection.execute(
        'UPDATE refresh_sessions SET revoked_at = UTC_TIMESTAMP() WHERE id = ?',
        [session.sessionId]
      );

      const sessionId = randomUUID();
      const refreshToken = createRefreshToken();
      await connection.execute(
        `INSERT INTO refresh_sessions (id, tenant_id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))`,
        [sessionId, session.tenant_id, session.user_id, hashRefreshToken(refreshToken)]
      );

      await connection.commit();
      res.json({
        data: tokenResponse(session, sessionId, refreshToken)
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  });

  router.post('/logout', authenticate, async (req, res) => {
    await pool.execute(
      `UPDATE refresh_sessions SET revoked_at = UTC_TIMESTAMP()
       WHERE id = ? AND tenant_id = ? AND user_id = ? AND revoked_at IS NULL`,
      [req.user.sessionId, req.user.tenantId, req.user.id]
    );

    res.json({ message: 'Sesión cerrada correctamente.' });
  });

  router.get('/me', authenticate, async (req, res) => {
    res.json({ data: req.user });
  });

  router.post('/change-password', authenticate, async (req, res) => {
    const input = validate(changePasswordSchema, req.body);
    const [users] = await pool.execute(
      'SELECT password_hash FROM users WHERE id = ? AND tenant_id = ?',
      [req.user.id, req.user.tenantId]
    );

    if (!users.length || !(await verifyPassword(input.currentPassword, users[0].password_hash))) {
      throw new AppError(400, 'La contraseña actual no es correcta.');
    }

    const passwordHash = await hashPassword(input.newPassword);
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();
      await connection.execute(
        `UPDATE users SET password_hash = ?, token_version = token_version + 1
         WHERE id = ? AND tenant_id = ?`,
        [passwordHash, req.user.id, req.user.tenantId]
      );
      await connection.execute(
        `UPDATE refresh_sessions SET revoked_at = UTC_TIMESTAMP()
         WHERE user_id = ? AND tenant_id = ? AND revoked_at IS NULL`,
        [req.user.id, req.user.tenantId]
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    res.json({ message: 'Contraseña actualizada. Inicia sesión de nuevo.' });
  });

  return router;
}

module.exports = createAuthRouter;
