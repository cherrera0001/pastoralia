# API

Base: la URL pública del servicio. Todas las respuestas son JSON salvo ICS y PDF. Los `POST` exigen `Content-Type: application/json` y, si traen `Origin`, debe ser el mismo host (protección CSRF). La sesión viaja en la cookie `sid` (`HttpOnly`, `SameSite=Lax`, `Secure` en producción).

`?distrito=<slug>` selecciona el distrito (por defecto, el primero). Fechas `YYYY-MM-DD`, horas `HH:MM`, zona America/Santiago.

## Códigos de error
| Código | Significado |
|---|---|
| 400 | datos inválidos (fecha, hora, congregación fuera del distrito, etc.) |
| 401 | sin sesión o sesión vencida/revocada |
| 403 | sin permiso; con `{"error":"reauth_required","url":"/auth/login?reauth=1"}` pide verificación reciente |
| 404 | no existe (o pertenece a otro distrito) |
| 409 | conflicto: versión vieja, duplicado, regla de negocio (p. ej. último administrador) |
| 415 / 429 / 500 | no es JSON / demasiadas solicitudes / error interno |

## Público (sin cuenta) — siempre la última revisión **publicada**
| Método y ruta | Descripción |
|---|---|
| `GET /healthz` | salud (consulta la base) |
| `GET /api/data` | `{me, today, district, congs, rev, items, login}`; `me` es `null` sin sesión |
| `GET /calendario.ics?iglesia=<id>` | calendario suscribible; incluye `X-PASTORALIA-REV` |
| `GET /api/v1/agenda?iglesia=&desde=&hasta=` | `{distrito, revision, actividades[]}`; CORS abierto, solo lectura |
| `GET /api/v1/congregaciones` | congregaciones activas |
| `GET /informativo.pdf?semana=&iglesia=` | PDF de la semana con el número de revisión |

## Identidad
| Ruta | Descripción |
|---|---|
| `GET /auth/login[?reauth=1]` | redirige a Google (código + PKCE, `state`, `nonce`); `reauth=1` fuerza `prompt=login` (Google no emite `auth_time`; se valida solo si viene) |
| `GET /auth/callback` | valida el `id_token`, exige correo verificado e invitación vigente o acceso activo; emite la sesión |
| `POST /auth/logout` | cierra la sesión |

## Con sesión
| Método y ruta | Quién | Descripción |
|---|---|---|
| `GET /api/draft` | editores | borrador editable + `pending` por congregación |
| `POST /api/data` | editores de esa congregación | crear/editar `{kind,c,date,end,time,title,who,…,key,ver}`; `{key,ver,remove:true}` elimina (lógico); versión vieja → 409. Los contactos solo se publican con `publishPhone/publishPhoto:true` (queda registrada la decisión) |
| `GET /api/publish/revisions?congregation=` | editores | historial de revisiones |
| `POST /api/publish` | publicadores, **reautenticación ≤ 15 min** | `{congregation, action:"publish"\|"revert"\|"withdraw", rev?}`; siempre agrega una revisión |
| `GET /api/people` | editores | candidatos a asignar (nombre y correo) |
| `GET /api/assignments` · `POST /api/assignments` | responsable · coordinador | mis asignaciones · `{item_key, assignee}` crea una propuesta (vence en 48 h) |
| `POST /api/assignments/:id/respond` | solo el responsable | `{accept:true\|false}`; idempotente; rechazar o renunciar abre un caso; el motivo **no se guarda** |
| `GET /api/cases` · `POST /api/cases/:id/replacement` | coordinación | casos de su ámbito · `{assignee}` propone reemplazo |
| `GET /api/exceptions` · `POST /api/exceptions/:id/resolve` | pastor / administrador | excepciones abiertas (una por caso) · marcar atendida |
| `GET/POST /api/pastoral` | cada usuario | agenda privada propia; el POST informa cruces |

## Administración (`/api/admin`, administradores; `POST` exige reautenticación reciente)
| Petición | Efecto |
|---|---|
| `GET /api/admin[?distrito=]` | `{congregations, users (con state: pendiente/activo/expirado/revocado), history, trash}` del distrito |
| `POST {action:"access", op:"invite", email, name, role, congregations[], admin?}` | invita (vence en 7 días); `role`: `coordinador` (registrador) · `publicador` · `pastor` |
| `… op:"update"` | cambia rol, alcance o administrador (no deja al distrito sin administrador activo) |
| `… op:"resend"` / `"cancel"` / `"revoke"` / `"reactivate"` | reenviar · cancelar invitación · revocar (corta sesiones abiertas) · volver a invitar |
| `POST {action:"cong", id?, name, color, kind, archived?}` | crea/edita/archiva congregación (archivar retira lo público) |
| `POST {action:"district", slug, name, org}` | crea distrito (solo plataforma) |
| `POST {restore:true, key, …}` | recupera un registro de la papelera |

Nunca se devuelven ni se guardan tokens ni identificadores de sesión en el historial.
