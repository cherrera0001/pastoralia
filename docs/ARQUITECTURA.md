# Arquitectura y flujos

## Componentes
```mermaid
flowchart LR
  V[Visitante] -->|lectura pública| FE
  U[Usuario autenticado] --> FE[Front · public/app.js<br/>sin build, móvil primero]
  FE -->|JSON · cookie HttpOnly| API[Backend · src/app.mjs<br/>rutas, sesión, CSRF]
  API --> CORE[Núcleo · src/core.mjs<br/>permisos · publicación · reemplazos · accesos]
  API --> AUTH[Auth · src/auth.mjs<br/>OpenID Connect + PKCE]
  AUTH <-->|código + id_token| G[(Google)]
  CORE --> DB[(PostgreSQL<br/>db/migrations)]
  API -.->|ICS · API v1 · PDF| EXT[Calendarios y sistemas externos]
  TOOLS[src/tools<br/>import en seco · backup/restore · seed demo] --> DB
```

## Publicación: borrador ≠ público
```mermaid
stateDiagram-v2
  [*] --> Borrador: crear/editar (Registrador)
  Borrador --> Publicada: publicar (Publicador) → nueva revisión
  Publicada --> Borrador: editar (la revisión vigente NO cambia)
  Publicada --> Publicada: revertir a revisión N → NUEVA revisión
  Publicada --> Retirada: retirar / archivar congregación → NUEVA revisión
  Retirada --> Publicada: publicar
```
Lectura pública, ICS, API v1 y PDF salen **solo** de la última revisión publicada y llevan su número.

## Reemplazo de un responsable
```mermaid
stateDiagram-v2
  [*] --> Propuesta: coordinador asigna
  Propuesta --> Aceptada: responsable acepta (único confirmado)
  Propuesta --> Rechazada: responsable rechaza → abre CASO
  Propuesta --> Vencida: pasa el plazo (48 h) → abre CASO
  Aceptada --> Rechazada: renuncia → abre CASO
  state "Caso de reemplazo" as C {
    [*] --> Abierto
    Abierto --> Resuelto: un reemplazo acepta
    Abierto --> SinCobertura: vence plazo (24 h) sin gestión → UNA excepción al pastor
    SinCobertura --> Abierto: coordinador propone nuevo reemplazo
    SinCobertura --> Resuelto: reemplazo acepta (excepción atendida)
  }
```

## Acceso (HU-ACCESOS)
```mermaid
stateDiagram-v2
  [*] --> Pendiente: administrador invita (vence en 7 días)
  Pendiente --> Activo: la persona entra con Google usando el mismo correo
  Pendiente --> Expirada: pasan 7 días
  Expirada --> Pendiente: reenviar
  Pendiente --> Revocado: cancelar invitación
  Activo --> Revocado: revocar (corta sesiones abiertas)
  Revocado --> Pendiente: volver a invitar
```
Reglas: sin autorregistro · nadie concede fuera de su distrito · el distrito conserva ≥ 1 administrador activo · publicar y administrar accesos exigen autenticación reciente (≤ 15 min).
