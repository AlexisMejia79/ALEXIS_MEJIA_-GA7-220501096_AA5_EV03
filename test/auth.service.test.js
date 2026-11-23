const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../src/services/password.service');
const { signAccessToken, verifyAccessToken } = require('../src/services/token.service');
const { registerSchema } = require('../src/schemas/auth.schema');
const validate = require('../src/utils/validate');

test('guarda y verifica contraseñas sin exponerlas en el hash', async () => {
  const password = 'VendedorSeguro2026';
  const passwordHash = await hashPassword(password);

  assert.notEqual(passwordHash, password);
  assert.equal(await verifyPassword(password, passwordHash), true);
  assert.equal(await verifyPassword('OtraClave2026', passwordHash), false);
  assert.equal(await verifyPassword(password, 'scrypt$999999999$8$1$00$00'), false);
});

test('valida la firma y el vencimiento del token de acceso', () => {
  const secret = 'secret-for-unit-tests-only-32-bytes';
  const now = Date.parse('2026-03-16T12:00:00.000Z');
  const token = signAccessToken({
    id: 8,
    tenant_id: 3,
    role: 'seller',
    token_version: 0
  }, 'session-id', secret, now);

  assert.equal(verifyAccessToken(token, secret, now).tenantId, 3);
  assert.throws(() => verifyAccessToken(`${token.slice(0, -1)}x`, secret, now));
  assert.throws(() => verifyAccessToken(token, secret, now + 16 * 60 * 1000));
});

test('normaliza el correo y rechaza contraseñas débiles en el registro', () => {
  const data = validate(registerSchema, {
    businessName: 'Mi negocio',
    displayName: 'Vendedora',
    email: '  USER@Example.COM ',
    password: 'VendedorSeguro2026'
  });

  assert.equal(data.email, 'user@example.com');
  assert.throws(() => validate(registerSchema, {
    businessName: 'Mi negocio',
    displayName: 'Vendedora',
    email: 'user@example.com',
    password: '1234567890'
  }), (error) => error.statusCode === 400);
});
