const express = require('express');

function createHealthRouter(pool) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  });

  return router;
}

module.exports = createHealthRouter;
