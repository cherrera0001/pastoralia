# Modelo Entidad–Relación — PastoralIA

Fuente de verdad: `db/migrations/*.sql` (PostgreSQL). Este diagrama se actualiza con cada migración.

```mermaid
erDiagram
  district ||--o{ congregation : "tiene"
  district ||--o{ app_user : "agrupa"
  district ||--o{ audit_event : "registra"
  congregation ||--o{ membership : "otorga roles en"
  app_user ||--o{ membership : "tiene"
  app_user ||--o{ session : "abre"
  congregation ||--o{ agenda_item : "contiene"
  agenda_item |o--o| agenda_item : "turno referencia anciano"
  congregation ||--o{ publication : "publica revisiones"
  app_user ||--o{ publication : "publica"
  agenda_item ||--o{ assignment : "se asigna"
  app_user ||--o{ assignment : "responde (assignee)"
  agenda_item ||--o{ replacement_case : "abre caso"
  replacement_case ||--o{ assignment : "propuestas de reemplazo"
  replacement_case ||--o| exception_alert : "escala (máx. una)"
  congregation ||--o{ exception_alert : "ámbito"
  app_user ||--o{ pastoral_commitment : "agenda privada"
  app_user ||--o{ audit_event : "actor"

  district { int id PK  text slug UK  text name  text org }
  congregation { int id PK  int district_id FK  text name  text color  text kind "church|group"  bool archived }
  app_user { int id PK  int district_id FK  text email UK "lower()"  text name  text status "Pendiente|Activo|Suspendido|Revocado"  bool is_admin  bool is_super  text google_sub UK  int invited_by FK  timestamptz invite_expires_at  timestamptz accepted_at  int revoked_by FK  timestamptz revoked_at  int version }
  membership { int user_id PK,FK  int congregation_id PK,FK  text role PK "coordinador|publicador|pastor" }
  session { text token_hash PK  int user_id FK  timestamptz expires_at  timestamptz auth_at }
  oidc_flow { text state PK  text verifier  text nonce }
  agenda_item { uuid id PK  int congregation_id FK  text kind  date date  date end_date  text time  text title  text who  uuid ref_item_id FK  jsonb team  bool publish_phone  int phone_decided_by FK  int version  timestamptz deleted_at }
  publication { int id PK  int congregation_id FK  int rev "UK con congregación"  text action "publish|revert|withdraw"  int actor_id FK  jsonb snapshot }
  assignment { int id PK  uuid item_id FK  int assignee_id FK  text status "propuesta|aceptada|rechazada|vencida"  timestamptz due_at  int case_id FK  int version }
  replacement_case { int id PK  uuid item_id FK  text status "abierto|resuelto|sin_cobertura"  timestamptz escalate_at  int version }
  exception_alert { int id PK  int case_id UK,FK  text reason  text status "abierta|atendida" }
  pastoral_commitment { int id PK  int owner_id FK  text title  date date  text time  text finish }
  audit_event { int id PK  timestamptz at  int actor_id FK  int district_id FK  text action  text label }
```

## Reglas que el esquema impone (no solo el código)
| Regla | Mecanismo |
|---|---|
| Un único responsable confirmado por turno | índice único parcial `one_confirmed` (`assignment`, estado `aceptada`) |
| Una sola propuesta viva por turno | índice único parcial `one_pending` |
| Un solo caso abierto por turno | `one_open_case` |
| Una sola excepción por caso (sin duplicados al repetir) | `exception_alert.case_id` UNIQUE |
| Correo único sin importar mayúsculas | índice `lower(email)` |
| Usuario de distrito siempre pertenece a un distrito | `CHECK (is_super OR district_id IS NOT NULL)` |
| Fechas coherentes y horas válidas | `CHECK` en `agenda_item` |
| La historia de publicación no se reescribe | solo `INSERT` en `publication`; `UNIQUE (congregation_id, rev)` |
| Estados de acceso: pendiente → activo (acepta al entrar con Google) · expirado (vence a los 7 días, se reenvía) · revocado | columnas `invite_expires_at`, `revoked_*` (migración 002) |
| El distrito conserva al menos un administrador activo | regla de servidor `accessOp` (probada: R1) |
| El contacto no sale sin decisión registrada | columnas `*_decided_by` + proyección (probado) |

## Aislamiento entre distritos
Todo registro se liga a un distrito por `congregation_id → congregation.district_id`. La API filtra por ese vínculo en cada consulta y las pruebas verifican lectura, escritura, publicación e historial cruzados. Siguiente nivel de defensa (pendiente): *Row Level Security* de Postgres.

## Identidad
No hay contraseñas ni segundo factor propios. Ingreso con **Google (OpenID Connect, código + PKCE)**: el administrador **invita** (fila `Pendiente` con vencimiento); no hay autorregistro; en el primer ingreso se enlaza `google_sub`. El segundo factor lo exige la cuenta de Google (en Google Workspace lo impone la administración del dominio; en cuentas personales no puede forzarse desde la aplicación).
