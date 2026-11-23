const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const AppError = require('../errors/app-error');

const issuer = 'vendedores-api';
const accessTokenLifetimeSeconds = 15 * 60;
const refreshTokenLifetimeDays = 7;

function getTokenSecret() {
  const secret = process.env.JWT_SECRET;

  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error('Configura JWT_SECRET con al menos 32 caracteres aleatorios.');
  }

  return secret;
}

function signAccessToken(user, sessionId, secret = getTokenSecret(), now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: issuer,
    sub: String(user.id),
    tenantId: Number(user.tenant_id),
    role: user.role,
    tokenVersion: Number(user.token_version),
    sessionId,
    iat: issuedAt,
    exp: issuedAt + accessTokenLifetimeSeconds
  })).toString('base64url');
  const unsignedToken = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(unsignedToken).digest('base64url');

  return `${unsignedToken}.${signature}`;
}

function verifyAccessToken(token, secret = getTokenSecret(), now = Date.now()) {
  const parts = token.split('.');

  if (parts.length !== 3) {
    throw new AppError(401, 'La sesión no es válida. Inicia sesión de nuevo.');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const unsignedToken = `${encodedHeader}.${encodedPayload}`;
  const expected = createHmac('sha256', secret).update(unsignedToken).digest();
  const actual = Buffer.from(encodedSignature, 'base64url');

  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError(401, 'La sesión no es válida. Inicia sesión de nuevo.');
  }

  let header;
  let claims;

  try {
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    throw new AppError(401, 'La sesión no es válida. Inicia sesión de nuevo.');
  }

  if (header.alg !== 'HS256' || claims.iss !== issuer ||
      !claims.sub || !claims.sessionId || !Number.isInteger(claims.exp) ||
      claims.exp <= Math.floor(now / 1000)) {
    throw new AppError(401, 'La sesión venció o no es válida. Inicia sesión de nuevo.');
  }

  return claims;
}

function createRefreshToken() {
  return randomBytes(48).toString('base64url');
}

function hashRefreshToken(token) {
  return createHmac('sha256', getTokenSecret()).update(token).digest('hex');
}

module.exports = {
  accessTokenLifetimeSeconds,
  refreshTokenLifetimeDays,
  getTokenSecret,
  signAccessToken,
  verifyAccessToken,
  createRefreshToken,
  hashRefreshToken
};
