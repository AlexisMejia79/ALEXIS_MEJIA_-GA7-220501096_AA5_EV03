# Documentación de servicios REST

## Convenciones

- URL local: `http://localhost:3001/api`.
- Solicitudes y respuestas con JSON, salvo `GET /sync/events` (SSE).
- Valores monetarios en pesos colombianos (COP).
- Todas las rutas, excepto `GET /health` y `/auth/register`, `/auth/login`, `/auth/refresh`, requieren:

  ```http
  Authorization: Bearer <accessToken>
  ```

- Los perfiles disponibles son `admin` y `seller`. Cada comercio solo puede consultar sus propios datos. Las operaciones de gestión de productos, clientes, proveedores, perfiles y ajustes requieren `admin`; `seller` puede registrar ventas y consultar sus propios reportes.
- Respuesta de error:

  ```json
  {
    "error": {
      "message": "Revisa los datos enviados.",
      "details": [{ "field": "price", "message": "..." }]
    }
  }
  ```

- Códigos frecuentes: `400` datos inválidos, `401` sesión ausente o vencida, `403` perfil sin permiso, `404` recurso no encontrado, `409` conflicto o falta de existencias, `429` demasiadas solicitudes y `500` error interno. Para facilitar pruebas locales, `NODE_ENV=development` permite 30 registros por hora y 60 inicios/renovaciones de sesión cada 15 minutos. En `production` se conservan límites más bajos.

## Cuenta y perfiles

### `POST /auth/register` — público

Crea un comercio y su primer perfil administrador. Si la base ya contiene el comercio inicial con perfiles, cada registro posterior crea un comercio separado.

```json
{
  "businessName": "Frutas de Alexis",
  "displayName": "Alexis Mejía",
  "email": "alexis@example.com",
  "password": "VendedorSeguro2026"
}
```

La contraseña requiere al menos 10 caracteres, letra y número. El correo se guarda en minúsculas. Responde `201` con el perfil (nunca con la contraseña).

### `POST /auth/login` — público

```json
{ "email": "alexis@example.com", "password": "VendedorSeguro2026" }
```

Responde `200` con `data.user`, `data.accessToken`, `data.refreshToken`, `data.tokenType` (`Bearer`) y `data.expiresIn` (segundos). El access token vence en 15 minutos; el refresh token dura 7 días y se renueva de forma rotatoria.

### `POST /auth/refresh` — público

Envía el `refreshToken` actual. Devuelve un nuevo par de tokens y revoca el anterior. Un token vencido o ya utilizado responde `401`.

### `POST /auth/logout`

Revoca la sesión actual. El access token de esa sesión deja de ser aceptado inmediatamente.

### `GET /auth/me`

Devuelve el perfil autenticado con su `id`, `tenantId`, nombre, correo y rol.

### `POST /auth/change-password`

```json
{
  "currentPassword": "VendedorSeguro2026",
  "newPassword": "NuevaClaveSegura2026"
}
```

Verifica la clave actual y cierra las demás sesiones del perfil.

### Perfiles de vendedores

- `GET /users`: lista los perfiles del comercio (admin).
- `POST /users`: crea un vendedor:

  ```json
  { "displayName": "María Pérez", "email": "maria@example.com", "password": "Vendedora2026" }
  ```

- `PATCH /users/{id}`: actualiza `displayName`, `role` (`admin` o `seller`) y/o `active` (`true`/`false`). No permite desactivar el último administrador activo.

## Productos e inventario

Todas estas rutas requieren token. Lectura para ambos perfiles; escritura para `admin`.

### `GET /products`

Parámetros opcionales: `search`, `active=true|false`, `limit` (1–100, default 50), `offset` (default 0).

### `POST /products`

```json
{
  "name": "Mango",
  "description": "Mango maduro por unidad",
  "price": 2500,
  "cost": 1400,
  "stock": 12,
  "unit": "unidad",
  "supplierId": null,
  "imageUrl": "https://sitio-de-imagen-libre/imagen.jpg",
  "imageAttribution": "Autor y fuente de la imagen"
}
```

Obligatorios: `name`, `price` y `stock`. `unit` usa `unidad` por defecto. `cost` admite `null`; si no se registra costo, los informes no presentan ese margen como conocido. `supplierId` debe pertenecer al mismo comercio. La URL y la atribución son opcionales; usa imágenes con licencia libre y guarda la atribución requerida por su fuente. La API conserva una URL y su crédito, no descarga ni almacena el archivo.

### `GET /products/{id}`

Devuelve nombre, descripción, precio, costo, existencias, unidad, proveedor, URL/atribución de imagen, estado y `version`.

### `PATCH /products/{id}`

Actualiza los campos enviados. Puede enviarse `version` con la versión leída; si otro dispositivo ya modificó el producto, responde `409` y no sobrescribe el cambio. Los ajustes de stock quedan en el historial.

```json
{ "stock": 14, "version": 1 }
```

### `DELETE /products/{id}`

Desactiva el producto y registra el cambio para sincronización; conserva ventas y movimientos anteriores. Responde `204`.

### `GET /reports/inventory`

Consulta movimientos de inventario. Filtros opcionales: `productId`, `from`, `to`, `limit`, `offset`. La respuesta muestra quién hizo el movimiento, cantidad, motivo, costo y referencia de venta.

## Clientes y proveedores

Los endpoints `/customers` y `/suppliers` comparten CRUD, paginación (`limit`, `offset`), filtro de texto (`search`) y filtro de estado (`active`). Las consultas están aisladas por comercio. Escritura y eliminación lógica requieren `admin`.

- `GET /customers` y `GET /suppliers`: lista.
- `POST /customers`:

  ```json
  { "name": "Cliente frecuente", "email": "cliente@example.com", "phone": "3001234567", "address": "Bogotá", "notes": "Prefiere pago por Nequi" }
  ```

- `POST /suppliers` acepta además `contactName` y `taxId`.
- `GET /{id}`, `PATCH /{id}`, `DELETE /{id}`: consulta, actualiza o desactiva.
- El `PATCH` acepta `version` para detectar cambios simultáneos. Una versión base desactualizada responde `409`.

## Ventas

### `GET /sales`

Filtros: `from`, `to` (fechas `AAAA-MM-DD`), `limit`, `offset`. El administrador consulta las ventas del comercio; un vendedor solo consulta las suyas.

### `POST /sales`

```json
{
  "paymentMethod": "nequi",
  "customerId": null,
  "items": [{ "productId": 1, "quantity": 2 }]
}
```

Medios aceptados: `cash`, `transfer`, `nequi`, `daviplata`. El cliente es opcional y debe pertenecer al comercio. El servidor obtiene los precios del inventario y realiza el descuento en una transacción. No permite productos inactivos, faltantes o con stock insuficiente. Puede enviarse un `syncId` UUID para que repetir la solicitud sea idempotente.

Responde `201` con total, vendedor, cliente y detalle que conserva precio, costo y nombre del producto al momento de la venta.

### `GET /sales/{id}`

Devuelve el encabezado y detalle de la venta. Un vendedor no puede consultar las ventas de otro perfil.

## Informes

Los parámetros de período `from` y `to` son fechas inclusivas. Si se omiten, se usa todo el historial.

- `GET /reports/daily?date=AAAA-MM-DD`: ventas y total en efectivo frente a pagos digitales. Sin fecha usa el día de Colombia.
- `GET /reports/products?from=...&to=...`: unidades vendidas, ingresos, costo conocido y margen bruto conocido por producto. El costo faltante no se inventa.
- `GET /reports/sellers?from=...&to=...`: conteo de ventas, ingresos, formas de pago, unidades y margen conocido por vendedor. El administrador ve el comercio; el vendedor solo su propio perfil.
- `GET /reports/sellers/{id}?from=...&to=...`: resumen individual con desglose por producto. Un vendedor no puede consultar a otra persona.

## Ajustes del comercio

- `GET /settings`: nombre del comercio, moneda COP, zona horaria `America/Bogota` y umbral de inventario bajo (por defecto 5).
- `PATCH /settings` (admin): actualiza `businessName`, `lowStockThreshold`, `currency` (solo `COP`) o `timeZone` (solo `America/Bogota`).

```json
{ "businessName": "Frutas de Alexis", "lowStockThreshold": 4 }
```

## Sincronización offline y en tiempo real

La aplicación cliente debe guardar localmente (por ejemplo, con IndexedDB) las acciones pendientes y enviarlas al recuperar conexión. El servidor compara `baseVersion`: nunca reemplaza una versión nueva sin confirmación.

### `POST /sync/operations`

Acepta hasta 50 operaciones por lote. Cada operación tiene su propia transacción e idempotencia. Para crear producto/cliente/proveedor, usa `baseVersion: 0`; para actualizar o eliminar, envía la versión que se descargó. Para ventas, usa `entityType: "sale"`, `operation: "create"` y `baseVersion: 0`.

```json
{
  "operations": [{
    "idempotencyKey": "76f4b042-0afc-47ac-9271-ed1e931a11dc",
    "entityType": "product",
    "operation": "upsert",
    "entityId": "c0f92835-92c7-4af4-84f3-0f47c0858aae",
    "baseVersion": 0,
    "data": { "name": "Mango", "price": 2500, "stock": 12, "unit": "unidad" }
  }]
}
```

Ejemplo de venta sincronizada:

```json
{
  "operations": [{
    "idempotencyKey": "76f4b042-0afc-47ac-9271-ed1e931a11dc",
    "entityType": "sale",
    "operation": "create",
    "entityId": "c0f92835-92c7-4af4-84f3-0f47c0858aae",
    "baseVersion": 0,
    "data": { "paymentMethod": "cash", "items": [{ "productId": 1, "quantity": 2 }] }
  }]
}
```

Cada resultado es `applied`, `conflict` o `invalid`. Una clave repetida con los mismos datos devuelve el resultado previo; usarla con otros datos da conflicto. Los conflictos incluyen versión del servidor y no aplican una sobreescritura. La venta se revalida contra el stock actual; si ya no hay suficientes unidades, el resultado es conflicto para revisión manual.

### `GET /sync/changes?cursor=0&limit=100`

Descarga cambios posteriores al cursor, aislados por comercio. Actualiza el cursor con `nextCursor` (también se envía en `X-Sync-Cursor`) y continúa consultando mientras `hasMore` sea `true`. Conserva el cursor local después de aplicar correctamente cada página.

### `GET /sync/events`

Abre un canal SSE con eventos `change` cuando hay actualizaciones mientras el cliente está conectado. El evento solo avisa que hay cambios; descarga los datos llamando a `/sync/changes`. Si se pierde la conexión, reconecta y recupera lo perdido con el cursor. La conexión SSE y el control de intentos se mantienen en memoria y requieren una sola instancia de servidor.

## Estado y validaciones

### `GET /health`

Comprueba que Express y MySQL/MariaDB respondan. No requiere token.

## Prueba guiada con Postman

1. Inicia XAMPP/MySQL y luego la API. Comprueba `GET http://localhost:3001/api/health`.
2. Abre el workspace Postman del proyecto y la colección **Vendedores API - pruebas**. La URL local, el encabezado Bearer y las variables de colección ya están configurados.
3. Pulsa **Run** y deja seleccionadas todas las solicitudes en su orden predeterminado. El flujo registra una cuenta exclusiva, obtiene el token automáticamente y prueba permisos, CRUD, ventas, informes e idempotencia.
4. Si el workspace todavía no muestra la colección, importa `postman/Vendedores-API.postman_collection.json`.
5. Al terminar, revisa que cada test tenga marca de aprobado. Cada ejecución deja datos de prueba permanentes en la base.

Las rutas no deben probarse desde una colección vieja sin token: al iniciar sesión, Postman guarda el token de acceso para las solicitudes protegidas.

También puedes usar Newman en PowerShell para ejecutar la colección Postman desde la terminal:

```powershell
npx.cmd --yes newman run postman\Vendedores-API.postman_collection.json
```
