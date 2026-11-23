# API para vendedores ambulantes

API REST en JavaScript para llevar un inventario sencillo, registrar ventas y consultar el resumen del día. Está pensada como backend liviano para una aplicación web que pueda usarse desde celulares.

## Requisitos

- Node.js 20 o superior.
- XAMPP con MySQL/MariaDB activo, o un servidor MySQL compatible.
- Postman para probar las solicitudes.

## Preparar el proyecto

1. Abre una terminal en la carpeta del proyecto.
2. Instala las dependencias:

   ```powershell
   npm.cmd install
   ```

3. En XAMPP, inicia **MySQL**. Puedes usar phpMyAdmin en `http://localhost/phpmyadmin`.
4. En phpMyAdmin, abre la pestaña **Importar**, selecciona `database/schema.sql` y ejecuta la importación. El script crea la base `vendedores_db` y sus tablas.
5. Crea tu archivo `.env` copiando `.env.example`:

   ```powershell
   Copy-Item .env.example .env
   ```

6. Si MySQL usa otra clave, usuario o puerto, actualiza esos valores en `.env`.
7. Inicia la API:

   ```powershell
   npm.cmd start
   ```

   La API comprueba la conexión a MySQL antes de iniciar. Si aparece un error, revisa que MySQL esté activo, que la base de datos exista y que las credenciales de `.env` sean correctas. El proyecto usa el puerto `3001` para no chocar con otros servidores que ya utilicen el `3000`.
8. Comprueba en el navegador o Postman que `http://localhost:3001/api/health` responda `200`.

Para acceder desde un celular conectado a la misma red Wi-Fi, cambia `HOST` a `0.0.0.0` en `.env`, reinicia la API y reemplaza `localhost` en Postman por la dirección IP local del computador. No publiques esta versión en Internet: aún no incluye inicio de sesión.

## Pruebas automáticas

```powershell
npm.cmd test
```

Estas pruebas verifican validaciones de datos, cálculo del total de una venta y protección contra ventas sin existencias.

## Pruebas con Postman

1. Importa `postman/Vendedores-API.postman_collection.json` en Postman.
2. Inicia el servidor con `npm.cmd start` y confirma que `http://localhost:3001/api/health` responda correctamente.
3. En el workspace `ALEXIS_MEJIA_ GA7-220501096_AA5_EV03`, abre la colección `Vendedores API - pruebas` y pulsa **Run**.
4. En Collection Runner, selecciona el modo **Functional**, deja las 12 solicitudes seleccionadas y pulsa **Run Vendedores API - pruebas**. La colección usa `http://localhost:3001/api`; el entorno `Vendedores API - Local` apunta al mismo servidor.
5. Comprueba que las 12 solicitudes y sus pruebas terminen sin errores. La colección guarda los identificadores del producto y la venta que crea.
6. La última solicitud desactiva el producto de prueba para conservar el historial; inicia otra ronda con **Crear producto**.

La URL inicial configurada en la colección y el entorno de Postman es `http://localhost:3001/api`. Si pruebas desde otro equipo, cambia `baseUrl` a `http://IP_DEL_COMPUTADOR:3001/api`.

## Endpoints

Todos los endpoints usan el prefijo `/api` y reciben o devuelven JSON. La documentación completa, incluidos parámetros y ejemplos, está en [`docs/api.md`](docs/api.md); el contrato OpenAPI está en [`docs/openapi.yaml`](docs/openapi.yaml).

| Método | Endpoint | Uso |
|---|---|---|
| GET | `/api/health` | Comprueba que la API y MySQL respondan. |
| GET | `/api/products` | Lista productos; permite buscar, paginar y filtrar activos. |
| POST | `/api/products` | Crea un producto. |
| GET | `/api/products/{id}` | Consulta un producto. |
| PATCH | `/api/products/{id}` | Actualiza los campos enviados. |
| DELETE | `/api/products/{id}` | Desactiva un producto sin borrar su historial. |
| GET | `/api/sales` | Lista ventas; permite filtrar por fechas y paginar. |
| POST | `/api/sales` | Registra una venta y descuenta existencias en una sola transacción. |
| GET | `/api/sales/{id}` | Consulta una venta con sus productos. |
| GET | `/api/reports/daily` | Resume ventas en efectivo y digitales para una fecha. |

## Decisiones del MVP

- Los precios se guardan en pesos colombianos con hasta dos decimales. El total se calcula en el servidor a partir de los precios guardados, no del valor enviado por el cliente.
- Los medios de pago aceptados son `cash`, `transfer`, `nequi` y `daviplata`.
- Al registrar una venta, el servidor valida y descuenta existencias dentro de una transacción. No permite vender productos inactivos o sin stock suficiente.
- La eliminación de productos es lógica para conservar el historial.
- La API todavía no tiene autenticación. Úsala solo en local o en una red privada mientras no se implemente acceso por usuario.

## Control de versiones

El proyecto está preparado para Git; `.gitignore` excluye las dependencias y credenciales locales. Para revisar el estado y guardar avances:

```powershell
git status
git add .
git commit -m "Crear API de inventario y ventas"
```

No se deben guardar contraseñas ni el archivo `.env` en Git.
