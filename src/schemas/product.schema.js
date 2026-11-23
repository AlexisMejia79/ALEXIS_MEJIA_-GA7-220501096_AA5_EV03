const { z } = require('zod');

const unitSchema = z.string().trim().min(1).max(30);
const optionalUrlSchema = z.string().url().max(2048).nullable().optional();
const productFields = {
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres.').max(100),
  description: z.string().trim().max(500).nullable().optional(),
  price: z.number().finite().positive().max(9999999999.99),
  stock: z.number().int().min(0).max(10000000),
  unit: unitSchema.default('unidad'),
  cost: z.number().finite().min(0).max(9999999999.99).nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  imageUrl: optionalUrlSchema,
  imageAttribution: z.string().trim().max(255).nullable().optional()
};

const createProductSchema = z.object(productFields).strict();
const updateProductSchema = z.object({
  name: productFields.name.optional(),
  description: productFields.description,
  price: productFields.price.optional(),
  stock: productFields.stock.optional(),
  unit: unitSchema.optional(),
  cost: productFields.cost,
  supplierId: productFields.supplierId,
  imageUrl: productFields.imageUrl,
  imageAttribution: productFields.imageAttribution,
  version: z.number().int().positive().optional()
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
