const { randomUUID, createHash } = require('node:crypto');
const AppError = require('../errors/app-error');
const { recordSyncChange, publishSyncChange } = require('./sync-change.service');

function prepareSale(items, products) {
  const productsById = new Map(products.map((product) => [Number(product.id), product]));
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

    const unitPriceCents = Math.round(Number(product.price) * 100);
    const lineTotalCents = unitPriceCents * quantity;
    totalCents += lineTotalCents;

    return {
      productId,
      productName: product.name,
      quantity,
      unitPrice: (unitPriceCents / 100).toFixed(2),
      unitCost: product.cost === null ? null : Number(product.cost).toFixed(2),
      lineTotal: (lineTotalCents / 100).toFixed(2)
    };
  });

  if (!Number.isSafeInteger(totalCents) || totalCents > 99999999999999) {
    throw new AppError(400, 'El total de la venta supera el valor permitido.');
  }

  return {
    items: saleItems,
    total: (totalCents / 100).toFixed(2)
  };
}

async function createSale(pool, {
  tenantId,
  userId,
  customerId = null,
  syncId = randomUUID(),
  idempotencyKey = null,
  paymentMethod,
  items,
  eventHub
}) {
  const connection = await pool.getConnection();
  let change;
  let response;
  const saleRequestHash = createHash('sha256').update(JSON.stringify({
    syncId,
    paymentMethod,
    customerId,
    items
  })).digest('hex');

  try {
    await connection.beginTransaction();

    if (idempotencyKey) {
      const [existingOperations] = await connection.execute(
        `SELECT request_hash, response_json FROM sync_operations
         WHERE tenant_id = ? AND idempotency_key = ? FOR UPDATE`,
        [tenantId, idempotencyKey]
      );
      if (existingOperations.length) {
        if (existingOperations[0].request_hash !== saleRequestHash) {
          throw new AppError(409, 'La clave de sincronización ya se usó con otros datos.');
        }
        await connection.commit();
        return { ...JSON.parse(existingOperations[0].response_json), replayed: true };
      }
    }

    if (customerId !== null) {
      const [customers] = await connection.execute(
        `SELECT id FROM customers
         WHERE id = ? AND tenant_id = ? AND is_active = 1 AND deleted_at IS NULL`,
        [customerId, tenantId]
      );
      if (!customers.length) {
        throw new AppError(400, 'El cliente no existe o no está activo en este comercio.');
      }
    }

    const productIds = items.map((item) => item.productId).sort((a, b) => a - b);
    const placeholders = productIds.map(() => '?').join(', ');
    const [products] = await connection.execute(
      `SELECT id, name, price, cost, stock, is_active FROM products
       WHERE tenant_id = ? AND id IN (${placeholders}) AND deleted_at IS NULL
       ORDER BY id FOR UPDATE`,
      [tenantId, ...productIds]
    );
    const sale = prepareSale(items, products);
    const [saleResult] = await connection.execute(
      `INSERT INTO sales (tenant_id, user_id, customer_id, sync_id, total, payment_method)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tenantId, userId, customerId, syncId, sale.total, paymentMethod]
    );

    for (const item of sale.items) {
      await connection.execute(
        `INSERT INTO sale_items
          (sale_id, product_id, quantity, unit_price, unit_cost, product_name, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          saleResult.insertId, item.productId, item.quantity, item.unitPrice,
          item.unitCost, item.productName, item.lineTotal
        ]
      );
      const [stockUpdate] = await connection.execute(
        `UPDATE products SET stock = stock - ?, version = version + 1
         WHERE id = ? AND tenant_id = ? AND stock >= ?`,
        [item.quantity, item.productId, tenantId, item.quantity]
      );
      if (!stockUpdate.affectedRows) {
        throw new AppError(409, `No hay suficientes unidades de "${item.productName}".`);
      }
      await connection.execute(
        `INSERT INTO inventory_movements
          (tenant_id, product_id, user_id, quantity_change, movement_type,
           unit_cost, reference_type, reference_id, notes)
         VALUES (?, ?, ?, ?, 'sale', ?, 'sale', ?, 'Salida por venta.')`,
        [
          tenantId, item.productId, userId, -item.quantity, item.unitCost,
          saleResult.insertId
        ]
      );
    }

    response = {
      id: Number(saleResult.insertId),
      syncId,
      sellerId: userId,
      total: sale.total,
      paymentMethod,
      customerId,
      items: sale.items
    };
    change = await recordSyncChange(connection, eventHub, {
      tenantId,
      entityType: 'sale',
      entityId: syncId,
      version: 1,
      payload: response
    });
    if (idempotencyKey) {
      await connection.execute(
        `INSERT INTO sync_operations (tenant_id, idempotency_key, request_hash, response_json)
         VALUES (?, ?, ?, ?)`,
        [tenantId, idempotencyKey, saleRequestHash, JSON.stringify(response)]
      );
    }
    await connection.commit();
    publishSyncChange(change);
    return response;
  } catch (error) {
    await connection.rollback();
    if (idempotencyKey &&
        ['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
      const [savedOperations] = await pool.execute(
        `SELECT request_hash, response_json FROM sync_operations
         WHERE tenant_id = ? AND idempotency_key = ?`,
        [tenantId, idempotencyKey]
      );
      if (savedOperations.length) {
        if (savedOperations[0].request_hash !== saleRequestHash) {
          throw new AppError(409, 'La clave de sincronización ya se usó con otros datos.');
        }
        return { ...JSON.parse(savedOperations[0].response_json), replayed: true };
      }
    }
    if (error.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'Esta venta ya se había sincronizado.');
    }
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { prepareSale, createSale };
