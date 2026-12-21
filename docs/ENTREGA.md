# Entrega: reparación contra la auditoría (ref. `abfec3f`)

Referencia auditada: `abfec3fe8cc2a03f9b9aaac63d3c728ea7b3898f`, que coincidía con `HEAD` de `main` al comenzar. Árbol limpio, sin cambios ajenos. Los cinco hallazgos seguían vigentes (las pruebas nuevas fallaban contra esa versión).

**Decisión de arquitectura tomada en esta entrega:** PostgreSQL con migraciones (reemplaza SQLite) e identidad con Google OpenID Connect (reemplaza el login y el TOTP caseros). Ver `docs/MER.md`, `docs/ARQUITECTURA.md`.

## Hallazgos de la auditoría
| # | Hallazgo | Antes | Después | Evidencia |
|---|---|---|---|---|
| 1 | Guardar = publicar; contacto permisivo | Bloqueante | **Corregido**: revisiones publicadas; borrador invisible en lectura, API v1, ICS y PDF; contacto solo con decisión registrada (alta, edición, importación) | `frontera P1–P5`, `operacion OP1` |
| 2 | Historial sin límite por distrito | Bloqueante | **Corregido**: `audit_event.district_id`; B no ve el historial de A | `frontera P6`, `accesos E7` |
| 3 | Autenticación casera; suite apagaba el MFA | Bloqueante | **Cambiado**: Google OIDC + PKCE (sin protocolo propio); la suite ya no apaga ningún control. **Límite:** el 2.º factor lo impone Google (ver abajo) | `identidad ID1–ID7`, `accesos R2` |
| 4 | Sin recorrido de reemplazo | Ausente | **Implementado y probado** extremo a extremo, incluida la variante vencida con **una** excepción | `reemplazo J1–J3`, E2E móvil |
| 5 | Compartir sin distrito; import destructivo; respaldo que se sobrescribe | Abierto | **Corregido**: enlace con distrito y revisión; importación **en seco**, como borrador, sin pisar; respaldo no se sobrescribe y se restaura solo en base vacía | `operacion OP1–OP2` |

## Matriz de las 38 historias
Estados: **Cumplida** (criterio probado, incluido su caso negativo) · **Parcial** · **No hallada**. «Cumplida» no significa aprobada por el pastor ni medida en piloto.

| HU | Antes | Después | Prueba / evidencia | Brecha |
|---|---|---|---|---|
| 01 | Parcial | Parcial | `docs/`, README | Sin acceso al original; reconstrucción por comportamiento |
| 02 | Parcial | Parcial | E2E móvil carga agenda | Paridad visual con el original no medida |
| 03 | Parcial | Parcial | E2E: carga y vacío | Falta simular carga lenta y fallo de red |
| 04 | Parcial | **Cumplida** | `accesos E3`: vigente, vencida, reenvío, cancelada, otro correo | Sin envío real de correo (se avisa a la persona fuera del sistema) |
| 05 | Parcial | Parcial | `accesos R2` reautenticación ≤ 15 min; `ID2` dominio Workspace | **MFA lo aplica Google; en cuentas personales no puede forzarse**. Google real aún no probado (sin credenciales) |
| 06 | Parcial | Parcial | `accesos E6`, `ID4` revocación inmediata | Recuperación por pérdida del 2.º factor = recuperación de la cuenta de Google (fuera de la app) |
| 07 | Bloqueo | **Cumplida** | `frontera P6–P7`, `accesos R1`, `api` permisos | Matriz rol×ámbito×acción no es exhaustiva |
| 08 | Bloqueo | Parcial | `accesos E7`: actor, momento, qué cambió, sin tokens | No audita lecturas ni exportaciones |
| 09 | Parcial | Parcial | sesión 12 h, logout, revocación, reautenticación | Sin cierre por inactividad |
| 10 | Parcial | Parcial | `api` archivar retira y bloquea | Ministerios sin modelar |
| 11 | Bloqueo | Parcial | `frontera P5`, `OP1` contacto opt-in | Sin padrón de personas |
| 12 | No hallado | No hallado | — | Vigencia de cargos |
| 13 | Bloqueo | Parcial | `frontera P1–P3` borrador → publicar | Falta el campo «lugar» |
| 14 | Parcial | Parcial | cobertura persistente (`cover`) en `J1/J2` | Límites de semana/mes sin pruebas |
| 15 | Parcial | Parcial | cruces solo en agenda pastoral | No hay choque por responsable entre congregaciones |
| 16 | No hallado | No hallado | — | Series recurrentes |
| 17 | Parcial | Parcial | revertir/retirar con historial `P4` | Cancelación publicada con aviso a afectados |
| 18 | No hallado | **Cumplida** | `J1`: solo el responsable, reintento sin duplicar | — |
| 19 | No hallado | **Cumplida** | `J1–J3`, índices únicos en la base | Dos candidatos simultáneos: se impide con una propuesta viva |
| 20 | No hallado | **Cumplida** | `J1` no escala · `J2` una excepción · reabierta | Plazos 48 h/24 h fijos: pendiente acordarlos con el pastor |
| 21 | No hallado | No hallado | — | Disponibilidad compartida |
| 22 | No hallado | No hallado | — | Suplencia con vigencia |
| 23 | Parcial | Parcial | enlace incluye distrito y revisión (código) | Sin prueba automatizada del diálogo de compartir |
| 24 | Bloqueo | Parcial | `P1–P4` revisión separada del dato editable | La vista previa del borrador muestra datos de editor, no la proyección pública exacta |
| 25 | Parcial | Parcial | PDF con contenido y revisión (`api`, `J1`) | PNG sigue generándose en el cliente |
| 26–27 | No hallado | No hallado | — | Avisos y estado de entrega |
| 28 | Parcial | Parcial | ICS con contenido y revisión | Suscripción real no probada |
| 29–32 | Parcial/No/No/Fuera | igual | — | Acompañamiento, piloto, IA |
| 33 | No verificado | Parcial | E2E en 390 px sin desborde horizontal | Teclado y lector de pantalla sin probar |
| 34 | Parcial | Parcial | 409 por versión; doble clic idempotente | Sin prueba de desconexión |
| 35 | Parcial | Parcial | `OP2` respaldo y restauración aislada | RPO/RTO sin acordar; `pg_dump` real no probado |
| 36 | No hallado | No hallado | — | Conservación y rectificación |
| 37 | Parcial | Parcial | CI + base por `DATABASE_URL` | Sin staging; `docker build` y Railway no verificados |
| 38 | Parcial | Parcial | CI con suite + E2E | Sin aprobación funcional ni piloto |
| **ACCESOS** | — | **Cumplida** | `accesos E1–E7`, `R1–R2`, E2E de la pantalla | MFA delegado a Google (ver arriba) |

## Evidencia (comandos y salida)
Ejecutados en `~/dev/pastoralia` con Node 24.
- `npm test` → ver «Estado final» más abajo.
- `node test/e2e-movil.mjs` → recorrido completo en Chrome 390×844: responsable rechaza → coordinador propone reemplazo → reemplazo acepta → la comunidad aún no lo ve → publicador publica → la comunidad lo ve; luego el administrador invita y cancela desde la pantalla.
- Defectos que solo encontró el navegador y que ya están corregidos: listas anidadas mostradas como `[object HTMLDivElement]`, contraste del botón «Ingresar con Google», y un clic que caía en el botón equivocado.

## Límites declarados
- Google real **no probado**: faltan `GOOGLE_CLIENT_ID/SECRET`. La suite usa un proveedor OIDC simulado que firma `id_token` RS256 reales y valida PKCE y `nonce`.
- PostgreSQL probado con PGlite (Postgres real compilado a WASM), no con un servidor Postgres administrado.
- No se certifica seguridad total, despliegue ni beneficio pastoral.

## Siguiente bloqueo
Crear el cliente OAuth en Google Cloud y provisionar PostgreSQL en Railway (ver `docs/INFRAESTRUCTURA.md`). Sin eso, la edición con datos reales queda deshabilitada (la aplicación es solo de lectura).

## Estado final (corrida de cierre)
| Comando | Resultado |
|---|---|
| `npm test` | 37 pruebas · 37 aprobadas · 0 fallos · exit 0 |
| `node test/e2e-movil.mjs` ×3 | 3/3 OK · exit 0 (una corrida anterior terminó con exit 1 sin mensaje de fallo y no se reprodujo en 4 intentos posteriores; se deja como observación) |
| `node --check` en todos los módulos | exit 0 |

## Cierre de la brecha «Postgres real» (21-dic-2026)
La suite ahora corre contra un servidor **PostgreSQL 19 real** además de PGlite (`TEST_DATABASE_URL`; en CI, contenedor `postgres:17`). Resultado local: 39 pruebas aprobadas sobre ambos motores y E2E móvil OK sobre Postgres real. Defectos que solo apareció con el motor real y ya están corregidos:
1. La restauración de respaldos serializaba mal las columnas `jsonb` que contienen listas (`team`, `snapshot`): habría fallado en producción.
2. El cliente `pg` no manejaba errores de conexión inactiva: un reinicio de la base habría tumbado el proceso.
3. Una prueba fallida dejaba conexiones abiertas y colgaba la ejecución en vez de reportar el error.
Además: límite de solicitudes por IP (`AB1–AB2`). Sigue pendiente probar Google real y un Postgres administrado.
