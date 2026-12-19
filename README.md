# PastoralIA (reconstrucción)

Reconstrucción de la agenda distrital Valdivia Sur a partir del comportamiento observado de la app original. Node ≥ 24, **sin dependencias** (`node:sqlite`), sin `node_modules`.

```bash
node seed.mjs      # datos FICTICIOS + admin admin@pastoralia.test (imprime código de invitación)
node server.mjs    # http://localhost:3000   (PORT, PASTORALIA_DB para cambiar)
npm test           # 7 pruebas: API pública, permisos por congregación, 409, invitaciones, agenda privada, TOTP (vector RFC 6238), PDF, límite de intentos, recepción
```

Ingresar: correo + código de invitación + contraseña nueva (10+ caracteres), la primera vez.

## Qué replica del original
Agenda semanal con tarjetas por congregación (ancianos en 0–1, director en 2–3), predicaciones/actividades, calendario mensual, directorio, compartir (enlace + PNG + PDF vía imprimir), edición por congregación con versión (`ver`) y 409, papelera con recuperar, historial, usuarios (Activo/Suspendido/Revocado), agenda pastoral privada con cruces, casillas «Mostrar teléfono/foto en la agenda pública».

## Diferencias deliberadas
- La URL (`semana`, `iglesia`, `vista`) se aplica antes de pintar; hay estados Cargando / vacío / error con Reintentar.
- Login propio con invitación de un solo uso en vez de «Ingresar con ChatGPT» (reemplazable por un proveedor con 2FA).
- `/api/data` público no emite `deleted` ni flags; teléfono/foto solo si la persona los publica.

## Operación
- `PASTORALIA_REQUIRE_2FA` (por defecto activo): sin TOTP la sesión no puede editar; el diálogo de activación aparece al ingresar.
- `node import.mjs export.json` importa un export del original; `node backup.mjs` respalda; `docker build` + volumen `/data` para desplegar (poner HTTPS delante, `NODE_ENV=production` marca la cookie `Secure`).
- PDF en servidor: `/informativo.pdf?semana=YYYY-MM-DD&iglesia=N`.

## Pendiente
Cargar datos reales con `import.mjs`, elegir hosting/dominio y prueba manual en móvil real.
