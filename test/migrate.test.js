const test = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../src/scripts/migrate');

test('prepara el esquema y aplica índices de forma compatible e idempotente', async () => {
  const statements = [];
  const indexes = new Set();
  const lockConnection = {
    async query(statement) {
      statements.push(statement);
      if (statement.includes('GET_LOCK')) return [[{ acquired: 1 }]];

      const indexMatch = statement.match(
        /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+`?([A-Za-z0-9_]+)`?\s+ON/i
      );
      if (indexMatch) indexes.add(indexMatch[1]);

      return [[]];
    },
    async execute(statement, parameters = []) {
      statements.push(statement);
      if (statement.startsWith('SELECT version')) return [[]];
      if (statement.includes('information_schema.statistics')) {
        return [indexes.has(parameters[1]) ? [{ index_name: parameters[1] }] : []];
      }
      return [[]];
    },
    release() {}
  };
  const connection = { getConnection: async () => lockConnection };

  await runMigrations(connection);
  const createdIndexes = statements.filter((statement) =>
    /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(statement)
  );

  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS products')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS sales')));
  assert.ok(statements.some((statement) => statement.includes('ALTER TABLE products')));
  assert.ok(statements.every((statement) => !/^(CREATE\s+DATABASE|USE)\b/i.test(statement.trim())));
  assert.equal(createdIndexes.length, 5);
  assert.ok(!statements.some((statement) => /ADD\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS/i.test(statement)));

  await runMigrations(connection);

  assert.equal(
    statements.filter((statement) => /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(statement)).length,
    createdIndexes.length
  );
});
