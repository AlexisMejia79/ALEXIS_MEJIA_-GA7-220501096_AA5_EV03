const test = require('node:test');
const assert = require('node:assert/strict');
const validate = require('../src/utils/validate');
const { createProductSchema, updateProductSchema } = require('../src/schemas/product.schema');
const { createSaleSchema } = require('../src/schemas/sale.schema');
const { getBogotaDate } = require('../src/utils/date');

test('aplica unidad por defecto y rechaza precios o inventario inválidos', () => {
  const product = validate(createProductSchema, {
    name: '  Agua  ',
    price: 2500,
    stock: 4
  });

  assert.equal(product.name, 'Agua');
  assert.equal(product.unit, 'unidad');
  assert.throws(() => validate(createProductSchema, {
    name: 'Agua',
    price: 0,
    stock: -1
  }), (error) => error.statusCode === 400);
});

test('no permite una actualización vacía ni productos repetidos en una venta', () => {
  assert.throws(() => validate(updateProductSchema, {}), (error) => error.statusCode === 400);
  assert.throws(() => validate(createSaleSchema, {
    paymentMethod: 'cash',
    items: [{ productId: 1, quantity: 1 }, { productId: 1, quantity: 2 }]
  }), (error) => error.statusCode === 400);
});

test('usa la fecha de Colombia para el resumen diario', () => {
  assert.equal(getBogotaDate(new Date('2026-03-16T02:00:00.000Z')), '2026-03-15');
});
