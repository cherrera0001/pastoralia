# PastoralIA

Agenda y coordinación para distritos de iglesias. Node ≥ 24 · PostgreSQL · ingreso con Google (OpenID Connect) · sin framework de front.

```bash
npm install
npm test                      # 36 pruebas sobre Postgres real (PGlite) + OIDC simulado con tokens firmados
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

Redirect URI a registrar en Google Cloud: `<PUBLIC_URL>/auth/callback`.

## Dónde mirar
- `docs/MER.md` — modelo entidad–relación y reglas impuestas por la base.
- `db/migrations/` — esquema versionado (`npm run migrate`).
- `docs/ENTREGA.md` — matriz de las 38 historias antes/después, evidencia, límites y siguiente bloqueo.
- `src/tools/import.mjs` (importación **en seco** por defecto) · `src/tools/backup.mjs` (respaldo y restauración en base vacía).

## Identidad y MFA — límite que importa
La aplicación **no guarda contraseñas ni implementa segundo factor**: lo hace Google. Para acciones críticas (publicar, administrar accesos) exige una autenticación reciente (≤ 15 min; `prompt=login` + `max_age`). Una cuenta personal de Google **no puede obligarse** a tener verificación en dos pasos desde esta aplicación; para garantizarlo hay que usar Google Workspace con 2SV obligatorio y `GOOGLE_ALLOWED_HD`.
