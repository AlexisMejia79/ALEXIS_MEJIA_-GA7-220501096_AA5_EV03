const { z } = require('zod');

const fields = {
  name: z.string().trim().min(2).max(120),
  contactName: z.string().trim().max(100).nullable().optional(),
  email: z.string().trim().email().max(254).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  taxId: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(255).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional()
};

const customerFields = {
  name: fields.name,
  email: fields.email,
  phone: fields.phone,
  address: fields.address,
  notes: fields.notes
};

const supplierFields = fields;

function createContactSchemas(contactFields) {
  return {
    create: z.object(contactFields).strict(),
    update: z.object({
      ...Object.fromEntries(
        Object.entries(contactFields).map(([field, schema]) => [field, schema.optional()])
      ),
      version: z.number().int().positive().optional()
    }).strict().refine((value) => Object.keys(value).some((field) => field !== 'version'), {
      message: 'Envía por lo menos un campo para actualizar.'
    }),
    id: z.object({ id: z.coerce.number().int().positive() }),
    query: z.object({
      search: z.string().trim().max(100).optional(),
      active: z.enum(['true', 'false']).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).default(0)
    }).strict()
  };
}

module.exports = {
  createContactSchemas,
  customerFields,
  supplierFields
};
