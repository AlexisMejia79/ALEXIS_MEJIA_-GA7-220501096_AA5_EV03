require('dotenv').config();
const pool = require('./config/database');
const { createApp } = require('./app');

async function startServer() {
  try {
    await pool.query('SELECT 1');
    const app = createApp(pool);
    const port = Number(process.env.PORT || 3000);
    const host = process.env.HOST || '127.0.0.1';
    const server = app.listen(port, host, () => {
      console.log(`API lista en http://${host}:${port}`);
    });

    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => {
        server.close(async () => {
          await pool.end();
          process.exit(0);
        });
      });
    }
  } catch (error) {
    console.error('No se pudo iniciar la API. Revisa la conexión y la base de datos:', error.message);
    process.exitCode = 1;
    await pool.end();
  }
}

startServer();
