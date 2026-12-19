# PastoralIA — Addendum v0.2 a la Especificación SDD

Fecha de revisión: 2026-12-19. Base: `PastoralIA_Especificacion_SDD.md` v0.1 (no modificado).
Evidencia: inspección de solo lectura de la app pública (HTML, bundles JS públicos y GET a `/api/data`, `/api/pastoral`, `/api/admin`). No se hizo ningún POST ni se copiaron datos personales.

## 1. Hallazgos confirmados en la app actual (as-is)

| ID | Hallazgo | Severidad | Historia afectada |
|---|---|---|---|
| H-01 | `GET /api/data` es público y entrega teléfonos y fotos de ancianos. **Es una función diseñada** (casillas «Mostrar teléfono/foto en la agenda pública» por persona); se replica en la reconstrucción. | Info / decisión D-1 | HU-07, HU-11, HU-21, HU-25 |
| H-02 | La API devuelve registros con `deleted: true` (4 turnos): el borrado es lógico y llega al navegador. | Media | HU-17, HU-36 |
| H-03 | El payload es un único objeto privado-y-público; no hay "proyección publicada" ni versiones (`ver` existe por ítem, pero no hay revisión de publicación). | Alta | HU-24, §5 |
| H-04 | `/api/pastoral` y `/api/admin` responden 403 al anónimo: bien. La autorización parece estar en servidor, pero **no se probó** con un editor real (matriz rol×ámbito). | Por verificar | HU-07 |
| H-05 | La URL pide `semana=2026-12-21&iglesia=0&vista=lectura`, pero el HTML inicial muestra "14 al 20 de diciembre", "Sin predicaciones ni actividades" y "Sin asignar": los parámetros no se aplican hasta que carga JS y los datos. Es exactamente el fallo de HU-03 y HU-23. | Media | HU-03, HU-23 |
| H-06 | Modelo plano: `kind` ∈ {talk, shift, event, elder, board, reception}, `c` = congregación (0–3 o null), `ministries`, `team`. Sin entidades de asignación, aceptación, reemplazo ni disponibilidad. Todo lo de E2 es construcción nueva. | Info | HU-14–22 |
| H-07 | Stack observado: Next-compatible (vinext/RSC) sobre Cloudflare, alojado en chatgpt.site, login "Ingresar con ChatGPT". Identidad y hosting dependen de una plataforma ajena; sin 2FA propio ni control del dominio. | Alta (continuidad) | HU-01, HU-05, HU-06, HU-35 |
| H-08 | Datos con ítems sin `date` (elder, board) mezclados con eventos: dificulta filtros por fecha. | Baja | HU-14 |
| H-09 | Fotos como base64 dentro del JSON: peso y exposición. | Media | HU-25, HU-33 |

## 2. Cambios propuestos a la especificación

### Nuevas historias
- **HU-39 · P0 — Minimizar la API pública.** Como responsable de datos quiero que la API anónima devuelva solo campos publicados (título, fecha, hora, congregación, nombre de rol público) para no exponer teléfonos, fotos ni borrados.
  - Aceptación: Dado un GET anónimo, cuando consulto `/api/public/agenda`, entonces no hay `phone`, `photo`, `deleted`, `team` ni campos privados. Teléfono/foto de ancianos solo se publican con consentimiento explícito y registrado.
  - Prueba: test automatizado que falla si la respuesta anónima contiene cualquier clave fuera de una lista blanca.
- **HU-40 · P0 — Consentimiento y retiro de datos publicados.** Quien aparece con foto/teléfono puede pedir retirarlos; se aplica a la vista, PDF/PNG y caché en ≤ 24 h. (Cubre la normativa chilena de datos personales: confirmar con asesor, no asumir.)
- **HU-41 · P0 — Migración de datos sin copiar desde la web.** Importar el estado actual solo desde un export entregado por el pastor/dueño (JSON), nunca raspando la API pública.

### Historias a ajustar
- **HU-01/02:** pasan a **bloqueadas por decisión D-0** (ver §3). Mientras no haya código, el camino es *reconstrucción guiada por comportamiento*, no migración.
- **HU-03:** agregar que el estado inicial respeta `semana`, `iglesia`, `vista` desde la URL antes de cargar (renderizado en servidor o skeleton con la semana correcta), y que "Semana actual" no aparezca si la semana pedida es otra.
- **HU-23:** el enlace compartido debe incluir versión publicada; `iglesia=N` es el índice de congregación (0=Alborada … 3=Estrella de la Mañana); ausente = todo el distrito. (Corregido: no está confirmado que 0 sea "todo el distrito" en el original.)
- **HU-25:** el PDF/PNG se genera en servidor desde la misma proyección pública; hoy no se verificó (limitación de §1).
- **HU-33:** añadir criterio de rendimiento: carga inicial < 3 s en 4G con ≤ 200 KB de JSON público.

### Prioridad
Adelantar HU-39 y HU-40 a **E0** (antes de cualquier funcionalidad nueva): hoy ya hay datos personales expuestos en producción.

## 3. Decisiones que faltan (agregar a la tabla de §2 del SDD)

| ID | Decisión | Quién | Bloquea |
|---|---|---|---|
| D-0 | ¿Quién es el dueño del proyecto actual y se puede obtener el código / export? Si no: se reconstruye. | Pastor + creador de la base | HU-01, HU-02, HU-41 |
| D-1 | ¿Se publican teléfonos y fotos de ancianos? ¿Con qué consentimiento? | Pastor + responsable de datos | HU-39, HU-40 |
| D-2 | Proveedor de identidad (Google/Microsoft con 2FA, o magic link + TOTP). El login ChatGPT no sirve como base institucional. | Responsable técnico | HU-04–06 |
| D-3 | Hosting y dominio propios (cuenta de la iglesia, no personal). | Responsable institucional | HU-35, HU-37 |
| D-4 | Mapa congregación↔índice: Alborada, Escuela de Valdivia, Fe y Esperanza, Estrella de la Mañana ↔ c=0..3. | Coordinación | HU-10, HU-23 |

## 4. Stack recomendado para vibe coding (propuesta, no decisión)

Next.js + TypeScript, Postgres con Row Level Security (Supabase o Neon + Auth.js), Zod en la frontera de API, Playwright (móvil) y Vitest para la matriz de permisos. Motivo: mismo paradigma que la app actual, datos relacionales y permisos aplicados en base de datos, despliegue en cuenta propia.
