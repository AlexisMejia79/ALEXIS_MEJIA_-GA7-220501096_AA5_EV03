# Documentación de la API

## Información general

- Base local: `http://localhost:3001/api`
- Formato de solicitud y respuesta: `application/json`
- Los precios se expresan en pesos colombianos (COP).
- Los parámetros `limit` y `offset` controlan la paginación. El límite máximo es 100.

Las respuestas de error tienen esta forma:

```json
{
  "error": {
    "message": "Revisa los datos enviados.",
    "details": [
      { "field": "price", "message": "Too small: expected number to be >0" }
    ]
  }
}
```

Los errores de validación devuelven `400`, los recursos inexistentes `404`, el inventario insuficiente `409` y los errores inesperados `500`.

## Salud del servicio

### `GET /health`

Comprueba también la conexión a la base de datos.

**Respuesta `200`:**

```json
{
  "status": "ok",
  "database": "connected",
  "timestamp": "2026-03-16T15:00:00.000Z"
}
```

Si MySQL no responde, se entrega un error `500`.

## Productos

### `GET /products`

Lista productos.

| Parámetro | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `search` | texto | No | Busca en el nombre y la descripción. |
| `active` | `true` o `false` | No | Filtra productos activos o inactivos. |
| `limit` | entero, 1–100 | No | Cantidad máxima; por defecto 50. |
| `offset` | entero, desde 0 | No | Cantidad de filas a omitir; por defecto 0. |

**Respuesta `200`:** `{ "data": [producto], "pagination": { "limit": 50, "offset": 0 } }`

### `POST /products`

Crea un producto.

**Solicitud:**

```json
{
  "name": "Agua",
  "description": "Botella de 600 ml",
  "price": 2500,
  "stock": 12,
  "unit": "botella"
}
```

`name`, `price` y `stock` son obligatorios. `name` debe tener entre 2 y 100 caracteres; `price` debe ser positivo; `stock` debe ser un entero no negativo. `description` es opcional, de hasta 500 caracteres. `unit` es opcional y por defecto vale `unidad`.

**Respuesta `201`:** `{ "data": { "id": 1, "name": "Agua", "price": 2500, "stock": 12, "active": 1 } }`

### `GET /products/{id}`

Devuelve el producto identificado por un ID entero positivo. Responde `404` cuando no existe.

### `PATCH /products/{id}`

Actualiza uno o más campos: `name`, `description`, `price`, `stock` y `unit`. Debe enviarse al menos un campo y los campos no enviados no cambian.

**Solicitud:**

```json
{ "price": 2700, "stock": 15 }
```

**Respuesta `200`:** `{ "data": { "id": 1, "price": 2700, "stock": 15 } }`

### `DELETE /products/{id}`

Desactiva el producto sin borrarlo de las ventas existentes. Devuelve `204` sin contenido o `404` si no existe un producto activo con ese ID.

## Ventas

### `GET /sales`

Lista ventas ordenadas de la más reciente a la más antigua.

| Parámetro | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `from` | fecha `AAAA-MM-DD` | No | Incluye ventas desde el inicio de este día. |
| `to` | fecha `AAAA-MM-DD` | No | Incluye todo este día. |
| `limit` | entero, 1–100 | No | Cantidad máxima; por defecto 50. |
| `offset` | entero, desde 0 | No | Cantidad de filas a omitir; por defecto 0. |

**Respuesta `200`:** `{ "data": [{ "id": 1, "total": 5000, "paymentMethod": "cash", "createdAt": "..." }], "pagination": { "limit": 50, "offset": 0 } }`

### `POST /sales`

Registra una venta; el servidor calcula el total con los precios del inventario y descuenta las unidades en una transacción.

**Solicitud:**

```json
{
  "paymentMethod": "nequi",
  "items": [
    { "productId": 1, "quantity": 2 }
  ]
}
```

`paymentMethod` acepta `cash`, `transfer`, `nequi` o `daviplata`. Incluye de 1 a 50 productos diferentes; cada `productId` y `quantity` debe ser entero positivo. Un producto agotado o inactivo no se puede vender.

**Respuesta `201`:**

```json
{
  "data": {
    "id": 1,
    "total": "5000.00",
    "paymentMethod": "nequi",
    "items": [
      { "productId": 1, "quantity": 2, "unitPrice": "2500.00", "lineTotal": "5000.00" }
    ]
  }
}
```

Una cantidad superior a las existencias devuelve `409` con la cantidad disponible y solicitada. La venta no queda guardada y el inventario no cambia.

### `GET /sales/{id}`

Devuelve los datos de la venta y sus productos, con `productName`, `quantity`, `unitPrice` y `lineTotal`. Si no existe, responde `404`.

## Resumen diario

### `GET /reports/daily?date=AAAA-MM-DD`

Devuelve el número de ventas, su total y el total recibido en efectivo frente a los demás medios de pago. Si no se envía `date`, usa la fecha actual de Colombia.

**Respuesta `200`:**

```json
{
  "data": {
    "date": "2026-03-16",
    "saleCount": 3,
    "total": 25000,
    "cashTotal": 10000,
    "digitalTotal": 15000
  }
}
```
