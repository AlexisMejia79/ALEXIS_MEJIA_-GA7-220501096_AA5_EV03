require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { notFoundHandler, errorHandler } = require('./middleware/error-handler');
const createHealthRouter = require('./routes/health.routes');
const createProductRouter = require('./routes/product.routes');
const createSaleRouter = require('./routes/sale.routes');
const createReportRouter = require('./routes/report.routes');

function createApp(pool) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
  app.use(express.json({ limit: '10kb' }));

  app.use('/api/health', createHealthRouter(pool));
  app.use('/api/products', createProductRouter(pool));
  app.use('/api/sales', createSaleRouter(pool));
  app.use('/api/reports', createReportRouter(pool));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
