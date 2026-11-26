# API para vendedores ambulantes

Backend REST en JavaScript y Express para administrar comercios, vendedores, productos, inventario, clientes, proveedores y ventas. Usa MySQL/MariaDB de XAMPP, permite autenticación por perfiles y ofrece una API de sincronización para aplicaciones que guardan cambios localmente cuando no hay conexión.

## Requisitos

- Node.js 20 o superior y npm.
- XAMPP con MySQL/MariaDB iniciado.
- Postman para las pruebas manuales.
- Git para versionar el proyecto.

## Instalación y primer inicio

1. Abre PowerShell en la carpeta del proyecto.
2. Instala las dependencias con `npm.cmd install`.
3. En XAMPP, inicia **MySQL**.
4. Copia la configuración de ejemplo y revisa el puerto y las credenciales de MariaDB:

   ```powershell
   Copy-Item .env.example .env
   ```

5. Genera una clave privada local para firmar las sesiones y guárdala en `.env` (no la compartas ni la subas a Git):

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

   Copia el resultado en `JWT_SECRET=`. Debe tener al menos 32 caracteres aleatorios.
6. El script de inicio aplica las migraciones incrementales automáticamente. Si deseas aplicarlas manualmente:

   ```powershell
   npm.cmd run db:migrate
   ```

   Para una base vacía, primero importa `database/schema.sql` en phpMyAdmin. La migración preserva los productos y las ventas existentes.
7. Inicia el servicio:

   ```powershell
   npm.cmd start
   ```

   El servicio usa `http://localhost:3001` de forma predeterminada. Confirma su estado en `http://localhost:3001/api/health`.
8. Crea el primer comercio con `POST /api/auth/register`. La primera cuenta de cada comercio queda como `admin`. No hay contraseñas predeterminadas.

> Para usarlo desde un celular en la misma red, establece `HOST=0.0.0.0` en `.env` y usa la IP local del computador. No expongas directamente el servidor de desarrollo a Internet; despliega detrás de HTTPS y configura `CORS_ORIGIN`.

## Funcionalidades

- Registro de comercio, inicio/cierre de sesión, renovación rotatoria de sesión y cambio de contraseña.
- Roles `admin` y `seller`, creación y administración de perfiles dentro de cada comercio.
- CRUD aislado por comercio para productos, clientes y proveedores. Las eliminaciones son lógicas.
- Inventario con movimientos de entrada, ajuste y venta; cada venta descuenta existencias dentro de una transacción.
- Registro de precio de costo, imagen URL y atribución de la imagen en cada producto. Guarda imágenes de fuentes con licencia libre y la atribución correspondiente; esta API guarda la referencia, no aloja el archivo.
- Informes diarios, por producto y por vendedor, con medios de pago e ingresos; el margen solo es conocido para ventas que tienen costo registrado.
- Sincronización incremental por cursor, claves de idempotencia, control de versión y conflictos `409` para revisión manual.
- Eventos Server-Sent Events para avisar a clientes conectados que hay cambios nuevos.

El backend no puede escribir archivos en el celular por sí solo. La aplicación cliente debe conservar las operaciones pendientes en IndexedDB, enviarlas cuando vuelva la conexión y presentar los conflictos para que la persona elija cómo resolverlos. Los eventos en vivo y el límite de intentos se mantienen en memoria y sirven para una sola instancia del servidor; para escalar a varias instancias se debe incorporar un servicio compartido de eventos y limitación.

## Pruebas automáticas

```powershell
npm.cmd test
```

Las pruebas validan autenticación y contraseñas, contratos de clientes y productos, cálculo de ventas y rechazo de existencias insuficientes.

## Despliegue gratuito en Render

El archivo `render.yaml` configura la API para Render. Conecta este repositorio como Blueprint y proporciona los valores de la base MySQL/MariaDB externa (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` y `DB_NAME`). Usa un proveedor que permita conexiones TLS desde Render y fija `DB_SSL=true`; configura `CORS_ORIGIN` con el origen HTTPS exacto del frontend. `JWT_SECRET` se genera de forma privada en Render.

**Base recomendada: [TiDB Cloud Starter](https://www.pingcap.com/tidb-cloud-starter/)**, compatible con el protocolo MySQL. La cuota gratuita publicada es de hasta 5 GiB de almacenamiento de filas y 50 millones de unidades de solicitud al mes por instancia elegible; una instancia Free se limita automáticamente al alcanzar la cuota. Confirma los límites vigentes y crea solo una instancia **Starter/Free**, nunca una Scalable. En el [inicio rápido oficial](https://docs.pingcap.com/tidbcloud/tidb-cloud-quickstart/) crea una base dedicada, copia los datos de conexión en las variables `DB_*` y activa TLS (`DB_SSL=true`). No compartas estas credenciales ni las coloques en archivos versionados.

Al arrancar, la API crea de forma idempotente las tablas base que falten y aplica migraciones; no elimina tablas ni registros existentes. En una instancia nueva, usa una base vacía dedicada.

El servicio web gratuito de Render se suspende tras 15 minutos sin tráfico, puede tardar cerca de un minuto en reactivarse y está pensado para pruebas/proyectos personales, no para disponibilidad de producción. Render no ofrece MySQL administrado gratis; no uses su Postgres gratuito para este backend y revisa el precio, límite y requisitos de pago del proveedor MySQL antes de aprovisionar nada. No agregues método de pago ni habilites un plan de pago.

## Probar en Postman

1. Inicia MySQL en XAMPP y ejecuta `npm.cmd start`.
2. Abre el workspace Postman del proyecto y selecciona la colección **Vendedores API - pruebas**. La colección y el entorno **Vendedores API - Local** ya están configurados con URL, autenticación, datos de prueba y orden de ejecución.
3. Usa `http://localhost:3001/api` como `baseUrl`; ajusta el host si Postman está en otro equipo.
4. Pulsa **Run** para ejecutar la colección completa. No necesitas copiar tokens ni llenar datos: el flujo genera la cuenta de prueba, inicia sesión y conserva el token para las solicitudes protegidas.
5. La colección genera un correo distinto cada vez. En desarrollo permite hasta 30 registros de prueba por hora; en producción se mantiene el límite más estricto.
6. Para inspeccionar los servicios, consulta `docs/api.md` o abre `docs/openapi.yaml` en un visor OpenAPI.

Si Postman no muestra todavía la colección del workspace, importa `postman/Vendedores-API.postman_collection.json`. Como alternativa, puedes ejecutar la misma colección con Newman desde PowerShell:

```powershell
npx.cmd --yes newman run postman\Vendedores-API.postman_collection.json
```

El Runner crea datos persistentes de prueba, igual que Postman.

## Endpoints

Todos los servicios usan el prefijo `/api`. Los endpoints protegidos requieren el encabezado:

```http
Authorization: Bearer <accessToken>
```

| Grupo | Endpoints principales |
|---|---|
| Cuenta | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/change-password` |
| Perfiles | `GET /users`, `POST /users`, `PATCH /users/{id}` |
| Productos | `GET/POST /products`, `GET/PATCH/DELETE /products/{id}` |
| Clientes y proveedores | `GET/POST /customers`, `GET/PATCH/DELETE /customers/{id}`, endpoints equivalentes bajo `/suppliers` |
| Ventas e inventario | `GET/POST /sales`, `GET /sales/{id}`, `GET /reports/inventory` |
| Informes | `GET /reports/daily`, `GET /reports/products`, `GET /reports/sellers`, `GET /reports/sellers/{id}` |
| Ajustes | `GET/PATCH /settings` |
| Sincronización | `POST /sync/operations`, `GET /sync/changes`, `GET /sync/events` (SSE) |

Ver [`docs/api.md`](docs/api.md) para contratos, ejemplos y el paso a paso de Postman.

## Versionamiento

El proyecto utiliza Git. Revisa y guarda los cambios con:

```powershell
git status
git add .
git commit -m "Completar API para vendedores"
```

`.env`, claves y otros datos locales están excluidos por `.gitignore`; no los agregues al repositorio.
