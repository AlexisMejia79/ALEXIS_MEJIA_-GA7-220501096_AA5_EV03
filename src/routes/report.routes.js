const express = require('express');
const validate = require('../utils/validate');
const { getBogotaDate } = require('../utils/date');
const { reportQuerySchema } = require('../schemas/sale.schema');

function createReportRouter(pool) {
  const router = express.Router();

  router.get('/daily', async (req, res) => {
    const { date } = validate(reportQuerySchema, req.query);
    const reportDate = date || getBogotaDate();
    const [rows] = await pool.execute(
      `SELECT COUNT(*) AS saleCount, COALESCE(SUM(total), 0) AS total,
              COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total ELSE 0 END), 0) AS cashTotal,
              COALESCE(SUM(CASE WHEN payment_method <> 'cash' THEN total ELSE 0 END), 0) AS digitalTotal
       FROM sales WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
      [`${reportDate} 00:00:00`, reportDate]
    );

    res.json({ data: { date: reportDate, ...rows[0] } });
  });

  return router;
}

module.exports = createReportRouter;
