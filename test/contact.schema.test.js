const test = require('node:test');
const assert = require('node:assert/strict');
const validate = require('../src/utils/validate');
const { createContactSchemas, customerFields } = require('../src/schemas/contact.schema');

test('valida clientes y permite limpiar datos opcionales', () => {
  const schemas = createContactSchemas(customerFields);
  const customer = validate(schemas.create, {
    name: 'Cliente frecuente',
    phone: '3001234567'
  });
  const update = validate(schemas.update, { email: null });

  assert.equal(customer.name, 'Cliente frecuente');
  assert.equal(update.email, null);
  assert.throws(() => validate(schemas.update, {}), (error) => error.statusCode === 400);
});
