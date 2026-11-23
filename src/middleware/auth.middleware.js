const AppError = require('../errors/app-error');
const { verifyAccessToken } = require('../services/token.service');

function createAuthMiddleware(pool) {
  return async function authenticate(req, res, next) {
    const authorization = req.get('authorization') || '';
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);

    if (!match) {
      throw new AppError(401, 'Inicia sesión para continuar.');
    }

    const claims = verifyAccessToken(match[1]);
    const [users] = await pool.execute(
      `SELECT u.id, u.tenant_id, u.display_name AS displayName, u.email, u.role,
              u.token_version AS tokenVersion
       FROM users u
       JOIN refresh_sessions rs ON rs.id = ?
         AND rs.user_id = u.id AND rs.tenant_id = u.tenant_id
       WHERE u.id = ? AND u.tenant_id = ? AND u.token_version = ? AND u.is_active = 1
         AND rs.revoked_at IS NULL AND rs.expires_at > UTC_TIMESTAMP()`,
      [claims.sessionId, claims.sub, claims.tenantId, claims.tokenVersion]
    );

    if (!users.length) {
      throw new AppError(401, 'La sesión ya no está activa. Inicia sesión de nuevo.');
    }

    req.user = {
      id: Number(users[0].id),
      tenantId: Number(users[0].tenant_id),
      displayName: users[0].displayName,
      email: users[0].email,
      role: users[0].role,
      sessionId: claims.sessionId
    };

    return next();
  };
}

function requireRole(...roles) {
  return function authorizeRole(req, res, next) {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new AppError(403, 'Tu perfil no tiene permiso para esta acción.');
    }

    return next();
  };
}

module.exports = { createAuthMiddleware, requireRole };
