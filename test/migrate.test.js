const test = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../src/scripts/migrate');

test('prepara el esquema base en una base vacía sin cambiar de base de datos', async () => {
  const statements = [];
  const lockConnection = {
    async query(statement) {
      statements.push(statement);
      if (statement.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      return [[]];
    },
    async execute(statement) {
      statements.push(statement);
      if (statement.startsWith('SELECT version')) return [[]];
      return [[]];
    },
    release() {}
  };
  const connection = { getConnection: async () => lockConnection };

  await runMigrations(connection);

  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS products')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS sales')));
  assert.ok(statements.some((statement) => statement.includes('ALTER TABLE products')));
  assert.ok(statements.every((statement) => !/^(CREATE\s+DATABASE|USE)\b/i.test(statement.trim())));
});
