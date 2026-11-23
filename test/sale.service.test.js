const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareSale } = require('../src/services/sale.service');

test('calcula el total con precios guardados y cantidades vendidas', () => {
  const sale = prepareSale(
    [{ productId: 1, quantity: 2 }, { productId: 2, quantity: 1 }],
    [
      { id: 1, name: 'Agua', price: 2500, stock: 5, is_active: 1 },
      { id: 2, name: 'Jugo', price: 1750.5, stock: 3, is_active: 1 }
    ]
  );

  assert.equal(sale.total, '6750.50');
  assert.deepEqual(sale.items.map((item) => item.lineTotal), ['5000.00', '1750.50']);
});

test('rechaza una venta que excede las unidades disponibles', () => {
  assert.throws(
    () => prepareSale(
      [{ productId: 1, quantity: 3 }],
      [{ id: 1, name: 'Agua', price: 2500, stock: 2, is_active: 1 }]
    ),
    (error) => error.statusCode === 409 && error.details.available === 2
  );
});

test('no vende productos inactivos ni inexistentes', () => {
  for (const product of [
    { id: 1, name: 'Agua', price: 2500, stock: 2, is_active: 0 },
    undefined
  ]) {
    assert.throws(
      () => prepareSale([{ productId: 1, quantity: 1 }], product ? [product] : []),
      (error) => error.statusCode === 404
    );
  }
});
