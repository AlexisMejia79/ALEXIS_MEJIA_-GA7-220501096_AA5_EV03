require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const pool = require('../config/database');

async function applyMigrationStatement(connection, statement) {
  const indexMatch = statement.match(
    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+`?([A-Za-z0-9_]+)`?\s+ON\s+`?([A-Za-z0-9_]+)`?\s*\(/i
  );

  if (!indexMatch) {
    await connection.query(statement);
    return;
  }

  const [, indexName, tableName] = indexMatch;
  const [existingIndexes] = await connection.execute(
    `SELECT 1
     FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?
     LIMIT 1`,
    [tableName, indexName]
  );

  if (!existingIndexes.length) {
    await connection.query(statement);
  }
}

async function runMigrations(connection = pool) {
  const lockConnection = await connection.getConnection();
  const lockName = 'vendedores-api-schema-migrations';

  try {
    const [lockRows] = await lockConnection.query('SELECT GET_LOCK(?, 30) AS acquired', [lockName]);

    if (lockRows[0].acquired !== 1) {
      throw new Error('No fue posible asegurar la migración de la base de datos.');
    }

    const schemaFile = path.resolve(__dirname, '..', '..', 'database', 'schema.sql');
    const schemaSql = await fs.readFile(schemaFile, 'utf8');
    const schemaStatements = schemaSql
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement && !/^(CREATE\s+DATABASE|USE)\b/i.test(statement));

    for (const statement of schemaStatements) {
      await lockConnection.query(statement);
    }

    await lockConnection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(120) NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (version)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const migrationDirectory = path.resolve(__dirname, '..', '..', 'database', 'migrations');
    const migrationFiles = (await fs.readdir(migrationDirectory))
      .filter((file) => file.endsWith('.sql'))
      .sort();

    for (const file of migrationFiles) {
      const [appliedRows] = await lockConnection.execute(
        'SELECT version FROM schema_migrations WHERE version = ?',
        [file]
      );

      if (appliedRows.length) {
        continue;
      }

      const sql = await fs.readFile(path.join(migrationDirectory, file), 'utf8');
      const statements = sql.split(';').map((statement) => statement.trim()).filter(Boolean);

      for (const statement of statements) {
        await applyMigrationStatement(lockConnection, statement);
      }

      await lockConnection.execute('INSERT INTO schema_migrations (version) VALUES (?)', [file]);
      console.log(`Migración aplicada: ${file}`);
    }
  } finally {
    try {
      await lockConnection.query('SELECT RELEASE_LOCK(?)', [lockName]);
    } finally {
      lockConnection.release();
    }
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => pool.end())
    .catch(async (error) => {
      console.error('No se pudieron aplicar las migraciones:', error.message);
      await pool.end();
      process.exitCode = 1;
    });
}

module.exports = { runMigrations };
