require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { notFoundHandler, errorHandler } = require('./middleware/error-handler');
const createHealthRouter = require('./routes/health.routes');
const createProductRouter = require('./routes/product.routes');
const createSaleRouter = require('./routes/sale.routes');
const createReportRouter = require('./routes/report.routes');
const createAuthRouter = require('./routes/auth.routes');
const createUserRouter = require('./routes/user.routes');
const createContactRouter = require('./routes/contact.routes');
const createSettingsRouter = require('./routes/settings.routes');
const createSyncRouter = require('./routes/sync.routes');

function createApp(pool, options = {}) {
  const app = express();
  const eventHub = options.eventHub;
  const corsOrigins = (process.env.CORS_ORIGIN || '*').split(',').map((origin) => origin.trim());

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({
    origin: corsOrigins.includes('*') ? '*' : corsOrigins,
    exposedHeaders: ['ETag', 'X-Sync-Cursor']
  }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', createHealthRouter(pool));
  app.use('/api/auth', createAuthRouter(pool));
  app.use('/api/products', createProductRouter(pool, eventHub));
  app.use('/api/sales', createSaleRouter(pool, eventHub));
  app.use('/api/reports', createReportRouter(pool));
  app.use('/api/users', createUserRouter(pool));
  app.use('/api/customers', createContactRouter(pool, eventHub, 'customer'));
  app.use('/api/suppliers', createContactRouter(pool, eventHub, 'supplier'));
  app.use('/api/settings', createSettingsRouter(pool));
  app.use('/api/sync', createSyncRouter(pool, eventHub));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
