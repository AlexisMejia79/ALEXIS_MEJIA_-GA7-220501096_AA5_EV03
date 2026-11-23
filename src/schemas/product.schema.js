const { z } = require('zod');

const unitSchema = z.string().trim().min(1).max(30);
const productFields = {
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres.').max(100),
  description: z.string().trim().max(500).nullable().optional(),
  price: z.number().finite().positive().max(9999999999.99),
  stock: z.number().int().min(0).max(10000000),
  unit: unitSchema.default('unidad')
};

const createProductSchema = z.object(productFields).strict();
const updateProductSchema = z.object({
  name: productFields.name.optional(),
  description: productFields.description,
  price: productFields.price.optional(),
  stock: productFields.stock.optional(),
  unit: unitSchema.optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'Envía por lo menos un campo para actualizar.'
});

const productIdSchema = z.object({
  id: z.coerce.number().int().positive()
});

const listProductsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  active: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();

module.exports = {
  createProductSchema,
  updateProductSchema,
  productIdSchema,
  listProductsQuerySchema
};
