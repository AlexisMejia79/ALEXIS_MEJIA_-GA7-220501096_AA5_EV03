const { z } = require('zod');

const createSaleSchema = z.object({
  paymentMethod: z.enum(['cash', 'transfer', 'nequi', 'daviplata']),
  customerId: z.number().int().positive().nullable().optional(),
  syncId: z.string().uuid().optional(),
  items: z.array(z.object({
    productId: z.number().int().positive(),
    quantity: z.number().int().positive().max(100000)
  }).strict()).min(1).max(50)
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, {
      message: 'Incluye cada producto una sola vez; ajusta la cantidad en ese producto.',
      path: ['items']
    })
}).strict();

const saleIdSchema = z.object({
  id: z.coerce.number().int().positive()
});

const listSalesQuerySchema = z.object({
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict().refine((query) => !query.from || !query.to || query.from <= query.to, {
  message: 'La fecha inicial no puede ser posterior a la fecha final.',
  path: ['from']
});

const reportQuerySchema = z.object({
  date: z.string().date().optional()
}).strict();

module.exports = {
  createSaleSchema,
  saleIdSchema,
  listSalesQuerySchema,
  reportQuerySchema
};
