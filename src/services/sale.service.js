const AppError = require('../errors/app-error');

function prepareSale(items, products) {
  const productsById = new Map(products.map((product) => [product.id, product]));
  let totalCents = 0;

  const saleItems = items.map(({ productId, quantity }) => {
    const product = productsById.get(productId);

    if (!product || !product.is_active) {
      throw new AppError(404, `No se encontró el producto ${productId} o está inactivo.`);
    }

    if (product.stock < quantity) {
      throw new AppError(409, `No hay suficientes unidades de "${product.name}".`, {
        available: product.stock,
        requested: quantity
      });
    }

    const unitPriceCents = Math.round(product.price * 100);
    const lineTotalCents = unitPriceCents * quantity;
    totalCents += lineTotalCents;

    return {
      productId,
      quantity,
      unitPrice: (unitPriceCents / 100).toFixed(2),
      lineTotal: (lineTotalCents / 100).toFixed(2)
    };
  });

  if (!Number.isSafeInteger(totalCents)) {
    throw new AppError(400, 'El total de la venta supera el valor permitido.');
  }

  return {
    items: saleItems,
    total: (totalCents / 100).toFixed(2)
  };
}

async function createSale(pool, { paymentMethod, items }) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const productIds = items.map((item) => item.productId).sort((a, b) => a - b);
    const placeholders = productIds.map(() => '?').join(', ');
    // El bloqueo evita que dos ventas gasten al tiempo las mismas existencias.
    const [products] = await connection.execute(
      `SELECT id, name, price, stock, is_active FROM products
       WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,
      productIds
    );
    const sale = prepareSale(items, products);
    const [saleResult] = await connection.execute(
      'INSERT INTO sales (total, payment_method) VALUES (?, ?)',
      [sale.total, paymentMethod]
    );

    for (const item of sale.items) {
      await connection.execute(
        `INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, line_total)
         VALUES (?, ?, ?, ?, ?)`,
        [saleResult.insertId, item.productId, item.quantity, item.unitPrice, item.lineTotal]
      );
      await connection.execute(
        'UPDATE products SET stock = stock - ? WHERE id = ?',
        [item.quantity, item.productId]
      );
    }

    await connection.commit();
    return {
      id: saleResult.insertId,
      total: sale.total,
      paymentMethod,
      items: sale.items
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { prepareSale, createSale };
