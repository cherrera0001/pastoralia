# PastoralIA

> **Autor material del proyecto: Pastor Rodrigo Peña** (Distrito Valdivia Sur, Iglesia Adventista del Séptimo Día). Ver [`AUTHORS.md`](AUTHORS.md). Licencia: aún no definida por el autor (todos los derechos reservados).

## URL actual

**https://pastoralia-production.up.railway.app** (Railway, PostgreSQL administrado). Es una URL provisoria: aún no se asigna un dominio propio (NIC).

Al asignar el dominio definitivo hay que, en este orden: (1) apuntar el dominio al servicio en Railway; (2) cambiar `PUBLIC_URL`; (3) agregar `https://<dominio>/auth/callback` en *URIs de redireccionamiento autorizados* del cliente OAuth de Google y en *Orígenes autorizados*; (4) actualizar esta sección. Mientras no se haga (3), el ingreso con Google fallará en el dominio nuevo.

Agenda y coordinación para distritos de iglesias. Node ≥ 24 · PostgreSQL · ingreso con Google (OpenID Connect) · sin framework de front.

```bash
npm install
npm test                      # 40 pruebas; con TEST_DATABASE_URL corren contra PostgreSQL real, sin ella sobre PGlite; OIDC simulado con tokens firmados
node test/e2e-movil.mjs       # recorrido completo en Chrome, viewport 390×844 (requiere Chrome)
DATABASE_URL=postgres://… npm start   # sin DATABASE_URL arranca con PGlite en memoria (solo desarrollo)
```

## Variables de entorno
| Variable | Para qué |
|---|---|
| `DATABASE_URL` | PostgreSQL (Railway, etc.). `PGSSL=1` si el proveedor exige TLS |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_URL` | Ingreso con Google. Sin ellas la app es solo de lectura |
| `GOOGLE_ALLOWED_HD` | (opcional) dominios de Google Workspace permitidos, separados por coma |
| `BOOTSTRAP_ADMIN_EMAIL` | Primer administrador: solo se usa si no hay usuarios; entra con su cuenta de Google |
| `BOOTSTRAP_DISTRICT_SLUG/NAME` | Distrito inicial (por defecto `valdivia-sur`) |
| `TRUST_PROXY=1` | Detrás de Railway u otro proxy: usa `X-Forwarded-For` para el límite de solicitudes por IP |
| `TEST_DATABASE_URL` | Solo pruebas: servidor PostgreSQL contra el que corre la suite (crea y borra una base por archivo) |

Redirect URI a registrar en Google Cloud: `<PUBLIC_URL>/auth/callback`.

## Qué es
Plataforma multi-distrito para publicar una agenda confiable y coordinar responsables: la comunidad ve lo **publicado**; el equipo trabaja en un **borrador**; un **publicador** autorizado publica; si alguien rechaza o no responde, la coordinación consigue un **reemplazo** y el pastor solo ve las **excepciones** sin resolver. Accesos por **invitación** con Google, sin autorregistro.

## Documentación
| Documento | Contenido |
|---|---|
| [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) | componentes y diagramas de estado (publicación, reemplazo, accesos) |
| [`docs/MER.md`](docs/MER.md) · `docs/diagrams/*.svg` | modelo entidad–relación y reglas impuestas por la base |
| [`docs/API.md`](docs/API.md) | todas las rutas, permisos y errores |
| [`docs/INFRAESTRUCTURA.md`](docs/INFRAESTRUCTURA.md) | Railway, Postgres, Google OAuth, variables, respaldo, CI |
| [`docs/ENTREGA.md`](docs/ENTREGA.md) | las 38 historias antes/después, evidencia, límites y siguiente bloqueo |
| [`docs/spec/`](docs/spec) | especificación SDD v0.1, adenda v0.2 y v0.3 (histórica) |

## Datos
`db/migrations/` define el esquema. `src/tools/seed-demo.mjs` siembra un distrito **ficticio** para desarrollo. Los datos reales de personas (teléfonos, fotos) **no se versionan** en el repositorio; se cargan con `src/tools/import.mjs` (en seco por defecto) directamente en la base de producción.

## Dónde mirar
- `docs/MER.md` — modelo entidad–relación y reglas impuestas por la base.
- `db/migrations/` — esquema versionado (`npm run migrate`).
- `docs/ENTREGA.md` — matriz de las 38 historias antes/después, evidencia, límites y siguiente bloqueo.
- `src/tools/import.mjs` (importación **en seco** por defecto) · `src/tools/backup.mjs` (respaldo y restauración en base vacía).

## Identidad y MFA — límite que importa
La aplicación **no guarda contraseñas ni implementa segundo factor**: lo hace Google. Para acciones críticas (publicar, administrar accesos) exige una autenticación reciente (≤ 15 min; `prompt=login`; Google no emite `auth_time`, así que no se usa `max_age`). Una cuenta personal de Google **no puede obligarse** a tener verificación en dos pasos desde esta aplicación; para garantizarlo hay que usar Google Workspace con 2SV obligatorio y `GOOGLE_ALLOWED_HD`.
