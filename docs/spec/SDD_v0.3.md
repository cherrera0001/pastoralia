> **Nota (v0.4):** el estado de implementación vigente está en `docs/ENTREGA.md`; las tablas de estado de este documento son históricas (v0.3 describía la versión sobre SQLite).

# PastoralIA — Especificación v0.3 (plataforma multi-distrito)

Reemplaza la orientación de v0.1/v0.2. Estado medido contra el código de `pastoralia-app/` el 2026-12-19. Leyenda: ✅ implementado y con prueba · 🟡 parcial · ❌ no existe.

## 1. Producto
PastoralIA es una **plataforma** para que cada distrito (agrupación de iglesias y grupos) publique una agenda confiable y gestione a sus responsables: quién está de turno, quién predica, qué actividades hay, quién puede editar qué. Distritos distintos conviven en la misma instalación sin ver ni modificar los datos de otros.

Fuera de alcance (sin cambio): consejería, expedientes, finanzas, padrón de membresía.

## 2. Arquitectura
| Capa | Qué es | Hoy |
|---|---|---|
| **Front** | Lo que se ve en el navegador: pantallas, formularios, filtros, lámina PNG. No decide permisos; solo los refleja. | `public/` (JS sin build) ✅ |
| **Backend / API** | Reglas y seguridad: login, 2FA, permisos por distrito y congregación, validación, versiones (409), auditoría, PDF, ICS. Es la única fuente de verdad. | `server.mjs` (Node 24) ✅ |
| **Base de datos** | Datos persistentes y restricciones. | SQLite (`node:sqlite`) 🟡 |
| **Hosting** | Dónde corre. | Local ✅ · producción ❌ |

**ADR-1 — Un solo servicio sirve front y API** (sin Vercel): mismo origen, cookies simples, sin CORS. Vercel (serverless) no encaja con un proceso persistente.
**ADR-2 — Hosting:** piloto en Railway con contenedor (`Dockerfile`) + volumen `/data` y SQLite; plataforma multi-distrito en Railway con **Postgres administrado**. La migración a Postgres exige capa de datos asíncrona y migraciones versionadas (HU-47).
**ADR-3 — Sin dependencias** mientras sea viable; auth propia mínima (invitación + contraseña + TOTP) con puerta abierta a un proveedor de identidad (HU-52).

## 3. Modelo de datos
`districts(slug, name, org)` → `congregations(id, district, name, color, kind[church|group], archived)` → `items(kind: talk|shift|event|elder|board|reception, c=congregación, versión, borrado lógico)`.
`users(email, district, admin, super, estado, totp)` ↔ `memberships(email, congregation, role)`. Además `sessions`, `history` (auditoría), `pastoral` (agenda privada por usuario).

## 4. Roles y permisos (denegación por defecto)
| Rol | Puede |
|---|---|
| Visitante | Leer la proyección pública del distrito (agenda, ICS, API v1). Sin teléfonos/fotos salvo que la persona los haya publicado. |
| Coordinador | Crear/editar/eliminar solo en las congregaciones de sus membresías (puede tener varias); agenda pastoral propia. Exige 2FA. |
| Administrador de distrito | Todo lo anterior en su distrito + mantenedores de usuarios y congregaciones, papelera, historial. |
| Plataforma (super) | Crea distritos; actúa en cualquiera. |
Archivada una congregación: no admite nuevas asignaciones; el historial se conserva.

## 5. Mantenedores (administración)
| Mantenedor | Estado |
|---|---|
| Usuarios: invitar, congregaciones múltiples, admin sí/no, activo/suspendido/revocado | ✅ |
| Congregaciones: crear, editar, color, tipo, archivar/reactivar | ✅ |
| Distritos (solo plataforma) | ✅ (crear); editar/archivar ❌ |
| Directorio de ancianos, directivas de grupo, recepción de diáconos | ✅ |
| Papelera e historial | ✅ |
| Integraciones (URLs ICS y API v1) | ✅ |
| Cargos con vigencia, ministerios como catálogo, plantillas de actividad/serie | ❌ |

## 6. Integraciones
✅ `GET /calendario.ics?distrito=&iglesia=` (suscribible en Google/Apple/Outlook, zona America/Santiago).
✅ `GET /api/v1/agenda?distrito=&iglesia=&desde=&hasta=` y `/api/v1/congregaciones` (JSON, CORS abierto, solo lectura, versionada).
✅ `GET /informativo.pdf?semana=&iglesia=`.
❌ Tokens de API con alcance, webhooks salientes, avisos por correo/WhatsApp, SSO.

## 7. Trazabilidad de historias
| ID | Historia | Estado | Evidencia / brecha |
|---|---|---|---|
| HU-01/02 | Identificar y reproducir lo actual | ✅ | Reconstruido desde el sitio público; sin código original |
| HU-03 | Cargando / vacío / error | 🟡 | Implementado; falta prueba de red lenta |
| HU-04 | Invitaciones de un uso | ✅ | test invitación |
| HU-05 | Segundo factor para editar | ✅ | TOTP (vector RFC 6238) |
| HU-06 | Recuperación y revocación | 🟡 | Revocación ✅; recuperación de 2FA/contraseña ❌ |
| HU-07 | Permisos en servidor | ✅ | Pruebas por congregación y distrito; matriz completa rol×acción 🟡 |
| HU-08 | Auditoría | 🟡 | Escrituras y accesos; no lecturas/exportaciones |
| HU-09 | Sesión segura | 🟡 | Expiración 12 h y revocación ✅; reautenticación en acciones críticas ❌ |
| HU-10 | Congregaciones sin perder historial | ✅ | test archivar |
| HU-11/12 | Datos mínimos / cargos con vigencia | 🟡/❌ | Directorio de ancianos ✅; vigencia ❌ |
| HU-13/14 | Actividades y turnos | ✅/🟡 | Sin campo «lugar»; huecos se ven como «Sin asignar» |
| HU-15 | Cruces | 🟡 | Solo agenda pastoral; no asignaciones entre congregaciones |
| HU-16/17 | Series; mover/cancelar con revisión | ❌/🟡 | Solo eliminar con papelera |
| HU-18–22 | Delegación, reemplazos, escalamiento, disponibilidad, suplencia | ❌ | E2 completa pendiente |
| HU-23 | Enlace reproduce selección | ✅ | Verificado en Chrome |
| **HU-24** | **Borrador → vista previa → publicar** | ❌ | **Hoy todo guardado es público al instante. Brecha P0** |
| HU-25 | PDF/PNG coinciden | 🟡 | PDF servidor ✅; PNG en cliente (dos generadores) |
| HU-26/27 | Avisos y estado de entrega | ❌ | |
| HU-28 | Exportar a calendario | ✅ | ICS |
| HU-29–32 | Acompañamiento, métricas, IA | ❌ | |
| HU-33 | Móvil y accesibilidad | 🟡 | Responsive; sin prueba en móvil real ni auditoría a11y |
| HU-34 | Conexión mala | 🟡 | 409 por versión; sin cola offline |
| HU-35 | Restauración | 🟡 | `backup.mjs` ✅; restauración probada ❌ |
| HU-36 | Conservación/rectificación | ❌ | |
| HU-37/38 | Pruebas ≠ producción; aprobación con evidencia | 🟡 | 8 pruebas automáticas; sin CI ni entorno de staging |
| HU-39 | API pública mínima | ✅ | Solo campos publicados; flags de foto/teléfono |
| HU-40 | Consentimiento y retiro | 🟡 | Casillas por persona ✅; registro de consentimiento ❌ |
| HU-41 | Importar desde export | ✅ | `import.mjs` |

### Historias nuevas de plataforma
| ID | Prio | Historia | Estado |
|---|---|---|---|
| HU-42 | P0 | Varios distritos aislados en una instalación | ✅ |
| HU-43 | P0 | Administrador gestiona congregaciones | ✅ |
| HU-44 | P0 | Usuario con varias congregaciones y rol de administrador | ✅ |
| HU-45 | P1 | Integración por ICS y API v1 | ✅ |
| HU-46 | P1 | Alta guiada de un distrito nuevo (asistente: distrito → congregaciones → primer admin) | ❌ |
| HU-47 | P0 | Postgres con migraciones versionadas y entorno de staging | ❌ |
| HU-48 | P1 | Tokens de API con alcance y webhooks salientes | ❌ |
| HU-49 | P1 | Observabilidad: logs estructurados, alertas, salud (`/healthz`) | ❌ |
| HU-50 | P1 | Avisos por correo/WhatsApp con estado de entrega | ❌ |
| HU-51 | P0 | Borrador y publicación con versiones (cierra HU-24) | ❌ |
| HU-52 | P1 | Proveedor de identidad externo (Google/Microsoft) y recuperación de cuenta | ❌ |

## 8. Madurez de la plataforma
| Nivel | Significado | Estado |
|---|---|---|
| N1 Réplica | Hace lo que el original | ✅ |
| N2 Operable | Admin de usuarios/congregaciones, 2FA, auditoría, respaldo | ✅ (falta restauración probada) |
| N3 Multi-distrito | Aislamiento e integraciones | ✅ funcional; ❌ onboarding y Postgres |
| N4 Producción | Hosting, HTTPS, CI, monitoreo, publicación con revisión | ❌ |
| N5 Coordinación | Reemplazos, delegación, avisos, métricas del piloto | ❌ |

## 9. Hoja de ruta (en orden)
1. **E-A Producción mínima:** HU-47 (Postgres + migraciones), HU-49 (`/healthz`, logs), CI con las pruebas, despliegue en Railway, prueba de restauración (HU-35).
2. **E-B Publicación:** HU-51 (borrador → vista previa → publicar con historial) y unificar PNG/PDF en servidor (HU-25).
3. **E-C Identidad:** HU-52, recuperación de cuenta (HU-06), reautenticación en acciones críticas (HU-09).
4. **E-D Coordinación (E2 del SDD):** HU-18–22 y avisos HU-26/27/50.
5. **E-E Plataforma:** HU-46, HU-48, métricas del piloto HU-31.

## 10. Definición de hecho
Criterio → prueba automatizada con caso negativo → verificación en navegador sobre el rol correspondiente → revisión → salida reversible. Cada entrega actualiza la tabla de la §7.

## 11. Decisiones abiertas (dueños en la v0.1, §2)
D-0 propietario del original y entrega de su código · D-1 política de foto/teléfono · D-2 proveedor de identidad · D-3 hosting y dominio en cuenta institucional · D-4 reglas de publicación (¿quién publica?) · D-5 nombre y propietario legal de la plataforma si sirve a varios distritos.
