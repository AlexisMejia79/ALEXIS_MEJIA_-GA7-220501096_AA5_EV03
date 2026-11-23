const { promisify } = require('node:util');
const { randomBytes, scrypt: scryptCallback, timingSafeEqual } = require('node:crypto');

const scrypt = promisify(scryptCallback);
const workFactor = 16384;
const blockSize = 8;
const parallelization = 1;
const keyLength = 64;

async function deriveKey(password, salt) {
  return scrypt(password, salt, keyLength, {
    N: workFactor,
    r: blockSize,
    p: parallelization,
    maxmem: 64 * 1024 * 1024
  });
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return `scrypt$${workFactor}$${blockSize}$${parallelization}$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, encodedHash) {
  const [algorithm, n, r, p, saltHex, keyHex] = encodedHash.split('$');

  if (algorithm !== 'scrypt' || !saltHex || !keyHex) {
    return false;
  }

  if (Number(n) !== workFactor || Number(r) !== blockSize || Number(p) !== parallelization ||
      !/^[0-9a-f]{32}$/i.test(saltHex) || !/^[0-9a-f]{128}$/i.test(keyHex)) {
    return false;
  }

  const expectedKey = Buffer.from(keyHex, 'hex');

  if (expectedKey.length !== keyLength) {
    return false;
  }

  const actualKey = await scrypt(password, Buffer.from(saltHex, 'hex'), expectedKey.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024
  });

  return timingSafeEqual(actualKey, expectedKey);
}

module.exports = { hashPassword, verifyPassword };
