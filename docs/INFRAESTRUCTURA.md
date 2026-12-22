# Infraestructura y operación

## Mapa
| Pieza | Servicio | Estado |
|---|---|---|
| Aplicación (front + API) | Contenedor Node 24 (`Dockerfile`) en **Railway** | Despliegue previo (versión anterior sobre SQLite) en `pastoralia-production.up.railway.app`; esta versión aún no se despliega |
| Base de datos | **PostgreSQL** administrado (Railway) · `DATABASE_URL` | por provisionar |
| Identidad | **Google OpenID Connect** | falta crear el cliente OAuth |
| Código y CI | **GitHub** (`cherrera0001/pastoralia`, privado) · Actions | activo |
| Desarrollo/pruebas | PGlite (Postgres compilado a WASM), sin instalar nada | activo |

## Variables de entorno
Ver el README. Obligatorias en producción: `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_URL`, `BOOTSTRAP_ADMIN_EMAIL` (solo para el primer arranque). `NODE_ENV=production` activa cookie `Secure` y HSTS.

## Puesta en marcha (orden recomendado)
1. **Google Cloud Console** → proyecto → *APIs y servicios* → *Pantalla de consentimiento* (tipo *Interno* si se usa Google Workspace; si no, *Externo*) → *Credenciales* → *Crear ID de cliente OAuth* → *Aplicación web*. *URI de redireccionamiento autorizado*: `<PUBLIC_URL>/auth/callback`. Guardar el ID y el secreto.
2. **Railway**: agregar *PostgreSQL* al proyecto; en el servicio de la app, `DATABASE_URL` = referencia al Postgres y `PGSSL=1` si corresponde; cargar las variables de Google y `PUBLIC_URL`.
3. Desplegar desde GitHub. Al arrancar la app aplica las migraciones (`db/migrations`) y, si no hay usuarios, registra al administrador inicial (`BOOTSTRAP_ADMIN_EMAIL`); esa persona entra con su cuenta de Google.
4. Verificar `GET /healthz` y entrar con Google. Retirar `BOOTSTRAP_ADMIN_EMAIL` si se desea.
5. Importar los datos reales **en seco** primero: `node src/tools/import.mjs export.json --district valdivia-sur` (agregar `--apply` para importarlos como borrador; luego decidir contactos persona por persona y publicar).

## Seguridad: qué garantiza el sistema y qué no
- Sin contraseñas propias ni autorregistro; invitación con vencimiento; revocación inmediata.
- Publicar y administrar accesos exigen autenticación reciente en Google (≤ 15 min).
- **El segundo factor lo aplica Google.** En cuentas personales no se puede forzar desde la aplicación; para garantizarlo, usar Google Workspace con verificación en dos pasos obligatoria y `GOOGLE_ALLOWED_HD`.
- CSRF: solo JSON y mismo origen. Cookies `HttpOnly`/`SameSite=Lax`. CSP restrictiva.
- Límite de solicitudes por IP: ingreso 60 / 10 min, escrituras 300 / min (en memoria: con más de una instancia hay que moverlo a un almacén compartido). Activar `TRUST_PROXY=1` en Railway.
- Cliente Postgres con manejador de errores de conexión inactiva (un reinicio de la base ya no tumba el proceso).
- Pendiente: Row Level Security en Postgres, rotación de secretos documentada.

## Respaldo y restauración
- Lógico y portable: `node src/tools/backup.mjs dump respaldo.json` / `restore respaldo.json` (solo sobre una base **vacía** y migrada; no respalda sesiones). Probado en base aislada (`OP2`).
- Recomendado en producción además: respaldos automáticos del Postgres administrado. Los objetivos de pérdida de datos y tiempo de recuperación (RPO/RTO) **aún no están acordados**.

## Integración continua
`.github/workflows/ci.yml`: `npm ci`, `npm test` (Postgres real + OIDC simulado con tokens firmados) y el recorrido E2E en Chrome móvil.

## Estado de producción (2026-12-22)
- Railway: servicio `pastoralia` (Dockerfile) + PostgreSQL administrado; `DATABASE_URL` por referencia al servicio Postgres; `TRUST_PROXY=1`, `NODE_ENV=production`.
- Ingreso real con Google (cliente OAuth con URIs de `localhost:3000` y de producción).
- Datos del distrito Valdivia Sur cargados con `src/tools/import.mjs` (47 registros, **como borrador**, contactos sin publicar). Los datos reales no se versionan en este repositorio.
- El importador corrige las fechas de fin anteriores al inicio (datos corruptos del sistema original) y las informa.

- URL vigente: https://pastoralia-production.up.railway.app (provisoria hasta asignar dominio propio; pasos de migración de dominio en el README, sección «URL actual»).
