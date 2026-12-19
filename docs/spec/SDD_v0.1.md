# PastoralIA — Especificación de producto y construcción (SDD)

**Versión:** 0.1, propuesta para revisión del pastor, coordinación distrital y responsable técnico. **No es una implementación ni una aprobación de las reglas.**

## 1. Qué producto estamos construyendo

PastoralIA debe permitir que un distrito coordine compromisos, personas y reemplazos, publique una agenda confiable y proteja el tiempo del pastor. La congregación sabe qué ocurre; el equipo local resuelve lo habitual; el pastor atiende las excepciones acordadas y conserva tiempo para acompañar y descansar.

**Comprobado en el sitio actual:** agenda semanal, calendario mensual, filtros para las cuatro congregaciones, turnos, predicaciones y actividades, vista de lectura y botones de resumen PDF/PNG y compartir. En la semana del 21 al 27 de diciembre la primera carga mostró vacío y, al completarse, aparecieron actividades y se habilitaron los botones. No se verificaron código, administración, permisos, generación efectiva de archivos ni la causa de esa transición.

**Alcance de esta aplicación:** organización distrital, usuarios y permisos, planificación, cobertura, disponibilidad, delegación, avisos, publicación, seguimiento logístico pastoral y operación. No guardar relatos de consejería, diagnósticos, confesiones, expedientes de menores ni datos financieros en la agenda. Donaciones, contabilidad y padrón de membresía no están definidos: requieren encargo, reglas y acceso propios antes de convertirse en módulos. IA opcional solo después de demostrar valor del flujo manual; nunca aprueba ni publica sola.

## 2. Decisiones que no puede inventar la IA

| Decisión | Quién la confirma | Qué bloquea |
|---|---|---|
| Quién asigna, publica y cancela por congregación; cuándo escala al pastor | Pastor + coordinación | Permisos de edición y delegación |
| Qué se comparte, a quién y qué pasa con nombres; excepciones de confidencialidad | Responsable de datos + pastor | Publicación, exportaciones y campos privados |
| Plazos de confirmación, qué es urgente, horarios silenciosos y quién cubre descansos | Pastor + coordinadores | Avisos y escalamiento |
| Quién controla código, dominio, datos y cuentas; recuperación y continuidad | Propietario técnico + responsable institucional | Cualquier migración o despliegue |
| Proveedor de identidad, segundo factor, revocación, conservación y recuperación de datos | Responsable técnico + institucional | Habilitar edición con datos reales |

No se decide que el pastor es dueño técnico, que todas las iglesias trabajan igual ni que el acceso se hereda del cargo religioso. Sin regla aprobada: quedar en simulación con datos ficticios.

## 3. Roles y modelo

| Rol inicial | Ámbito y límite |
|---|---|
| Visitante | Solo actividades y campos explícitamente publicados. |
| Responsable | Sus asignaciones; acepta o rechaza las propias. Sin acceso a notas de terceros. |
| Coordinador local | Planifica y asigna en sus congregaciones autorizadas, resuelve reemplazos y publica solo si tiene permiso explícito. |
| Secretaría distrital | Prepara agenda o publica según autorización asignada. No accede por defecto a acompañamientos privados. |
| Pastor | Ve escalaciones y planificación en su ámbito; gestiona su disponibilidad y lo pastoral que le corresponda. No es administrador técnico por defecto. |
| Administrador técnico | Opera identidad, infraestructura, auditoría técnica y restauración. No obtiene acceso pastoral automático. |

**Entidades mínimas:** distrito, congregación, ministerio, cuenta, membresía de acceso, cargo con vigencia, actividad, turno, asignación, bloque de disponibilidad, caso de reemplazo, solicitud logística pastoral mínima, aviso, revisión publicada, evento de auditoría. Cada dato privado tiene ámbito y responsable; IDs no otorgan acceso. La agenda es una vista de esos datos, no una segunda base.

**Estados separados:** actividad: borrador → lista para publicar → publicada → realizada; cancelación explícita. Asignación: propuesta → aceptada / rechazada / vencida; reemplazo conserva historial y no retira al anterior hasta confirmar, salvo que renuncie o se marque no disponible (entonces queda sin cobertura). Publicación: versión vigente, reemplazada o retirada. No confundir «publicada» con «cubierta». Auditar transiciones; no registrar secretos ni contenido íntimo. Hora de operación: America/Santiago; manejar cambios de hora y límites de semana y mes.

### Mapa de pantallas y salidas

| Vista | Para quién | Qué debe permitir |
|---|---|---|
| Agenda / calendario | Comunidad | Ver versión publicada, filtrar, compartir y descargar si corresponde. |
| Mis asignaciones | Responsable | Ver solo lo propio, aceptar, rechazar y ver cambio confirmado. |
| Mesa de coordinación | Coordinación / secretaría | Crear actividades y turnos; detectar huecos y cruces; resolver reemplazos; preparar publicación. |
| Hoy para el pastor | Pastor | Ver excepciones con próxima acción, compromisos propios, cobertura y tiempo protegido. |
| Publicación | Publicadores | Vista previa exacta, revisar cambios, publicar o retirar con historial. |
| Seguimiento privado | Equipo pastoral autorizado | Estado y responsable; solo logística mínima, sin contenido íntimo. |
| Administración | Responsables autorizados | Invitaciones, ámbitos, permisos, auditoría y operación. Sin acceso indiscriminado. |

**Prueba de separación:** dos usuarios con el mismo cargo y distinta congregación no ven ni modifican los mismos registros. Un usuario que puede editar no necesariamente puede publicar. La agenda pública no depende de que el visitante tenga cuenta.

## 4. Historias y aceptación

Cada entrada se transforma en un issue con dependencias, pruebas y evidencia de ejecución. **P0:** necesaria para operar el núcleo; **P1:** necesaria para completar el alcance; **P2:** opcional, solo con evidencia. «Dado… cuando… entonces…» indica el resultado observable. Los casos con decisiones pendientes se implementan solo con política acordada.


### A. Proyecto y continuidad

#### HU-01 · P0
Como mantenedor quiero identificar el proyecto editable y su entorno para evitar cambios en un sitio equivocado.

- **Aceptación:** Dado acceso autorizado, cuando inspecciono el código y despliegue, entonces registro versión, dependencias, datos, permisos y lo que no pude confirmar; el enlace público no se toma como acceso de edición.
- **Prueba / evidencia:** Inventario con rutas y evidencia; no copiar secretos.

#### HU-02 · P0
Como mantenedor quiero reproducir lo actual en un entorno aislado para conservar lo que ya sirve.

- **Aceptación:** Dada una copia autorizada o un entorno equivalente documentado, cuando la inicio con datos ficticios, entonces puedo recorrer agenda semanal, mensual y filtros sin consultar producción.
- **Prueba / evidencia:** Registrar comando, código de salida y prueba de navegación; si no hay código, separar diagnóstico de reconstrucción.

#### HU-03 · P0
Como visitante quiero distinguir una agenda vacía de una que todavía carga para no sacar una conclusión equivocada.

- **Aceptación:** Cuando la consulta no acaba, aparece «Cargando»; cuando termina sin actividades, aparece «No hay actividades»; cuando falla, aparece error y opción de reintentar.
- **Prueba / evidencia:** Probar carga lenta, vacío y fallo en el móvil; no mostrar «Sin asignar» como dato definitivo durante la carga.

### B. Identidad, seguridad y auditoría

#### HU-04 · P0
Como administrador quiero invitar a personas con cuentas individuales y permisos acotados.

- **Aceptación:** Dada una invitación para una congregación, solo su destinatario puede activarla, una vez y dentro de su vigencia; cancelar o vencer la invalida.
- **Prueba / evidencia:** Probar destinatario incorrecto, expiración y reuso; sin cuentas compartidas.

#### HU-05 · P0
Como usuario editor quiero autenticarme con un segundo factor sin complicar la consulta pública.

- **Aceptación:** Dado un proveedor compatible, no se habilita edición hasta completar el segundo factor exigido; visitante puede leer lo público sin cuenta.
- **Prueba / evidencia:** Probar acceso sin segundo factor, código incorrecto, vencido y reutilizado con el proveedor elegido.

#### HU-06 · P0
Como administrador quiero recuperar y revocar cuentas de forma verificable.

- **Aceptación:** Dado un teléfono perdido o una salida del equipo, se sigue recuperación verificada o revocación; se invalidan sesiones según la política y queda registro de quién aprobó.
- **Prueba / evidencia:** Probar revocación desde una sesión existente y recuperación sin conceder roles nuevos. Nunca pedir códigos por chat.

#### HU-07 · P0
Como coordinador quiero que mis permisos se apliquen en todos los canales.

- **Aceptación:** Dada autorización para A y no para B, editar B se rechaza sin alterar datos, incluso desde API; ser responsable de una actividad no concede edición distrital.
- **Prueba / evidencia:** Matriz rol × ámbito × acción en pruebas de servidor: lectura, edición, exportación y publicación.

#### HU-08 · P0
Como responsable institucional quiero saber quién hizo un cambio importante sin exponer información privada.

- **Aceptación:** Al asignar, aceptar, publicar, cancelar o cambiar permisos se registra actor, momento, acción y referencia; el público no puede consultar esa bitácora.
- **Prueba / evidencia:** Probar los eventos y que logs/exportaciones no incluyan códigos, secretos ni notas sensibles.

#### HU-09 · P0
Como usuario quiero conservar una sesión segura en mi teléfono.

- **Aceptación:** Al cerrar sesión, vencer o revocar acceso, una acción posterior protegida se rechaza; para acciones críticas se pide verificación reciente según política.
- **Prueba / evidencia:** Pruebas para sesión caducada y rol revocado; controles de sesión, TLS, límites de intentos y recuperación vía proveedor.

### C. Distrito, personas y cargos

#### HU-10 · P0
Como administrador autorizado quiero gestionar congregaciones y ministerios sin alterar el historial.

- **Aceptación:** Al archivar una congregación se bloquean nuevas asignaciones y se conserva su historial; no se borra de forma implícita.
- **Prueba / evidencia:** Probar entidad archivada y ausencia de efecto en congregaciones hermanas.

#### HU-11 · P0
Como secretaría quiero registrar solo los datos necesarios de las personas.

- **Aceptación:** Puedo corregir un contacto sin duplicar su identidad; sin permiso no aparecen teléfonos ni correos.
- **Prueba / evidencia:** Probar duplicados, edición y visibilidad aplicando minimización; sin importar chats o padrones sin autorización.

#### HU-12 · P0
Como coordinador quiero saber quién tiene un cargo vigente para no asignar a quien ya cambió de rol.

- **Aceptación:** Una asignación que excede la vigencia se bloquea o sigue una excepción expresamente aprobada y auditada.
- **Prueba / evidencia:** Probar fin de vigencia y evitar que el cargo modifique los permisos informáticos.

### D. Agenda y cobertura

#### HU-13 · P0
Como coordinador quiero crear actividades con lugar, hora, congregación y responsable.

- **Aceptación:** Una actividad con fecha inválida no se guarda; una válida queda en borrador hasta pasar por la publicación correspondiente.
- **Prueba / evidencia:** Probar horas invertidas, zona horaria y reintento sin duplicar.

#### HU-14 · P0
Como coordinador quiero programar turnos y ver períodos sin cobertura.

- **Aceptación:** Un turno sin responsable sigue visible como sin asignar; los turnos de la semana aparecen en su congregación y período correctos.
- **Prueba / evidencia:** Probar límites de semana, mes y año; distinguir cobertura pendiente, confirmada y ausente.

#### HU-15 · P0
Como coordinador quiero detectar cruces antes de comprometer a una persona.

- **Aceptación:** Dado un choque de horario o un bloque no disponible, el sistema lo señala antes de confirmar; solo una excepción autorizada puede continuar, si la política lo permite.
- **Prueba / evidencia:** Probar dos congregaciones, horas que se tocan y margen de traslado configurable si se aprueba.

#### HU-16 · P1
Como secretaría quiero crear una serie recurrente y corregir una fecha sin alterar lo demás.

- **Aceptación:** Al editar una ocurrencia, la serie conserva las demás; el usuario elige si cambia una fecha o las futuras.
- **Prueba / evidencia:** Probar feriados, fin de serie y cambios de hora; no cambiar una versión ya publicada silenciosamente.

#### HU-17 · P1
Como coordinador quiero mover o cancelar una actividad sin perder información.

- **Aceptación:** Cancelar no borra; mover genera una revisión y conserva el registro anterior; se identifican afectados.
- **Prueba / evidencia:** Probar cancelación de borrador, actividad publicada y reemplazo de horario.

### E. Delegación y excepciones

#### HU-18 · P0
Como responsable quiero confirmar o rechazar mi asignación sin depender del pastor.

- **Aceptación:** Solo el responsable autorizado puede responder; doble clic o reintento no duplica el cambio ni los avisos.
- **Prueba / evidencia:** Probar ambos resultados, reintento y acceso por otro usuario.

#### HU-19 · P0
Como coordinador quiero gestionar reemplazos con confirmación explícita.

- **Aceptación:** El reemplazo no aparece como confirmado hasta que la persona acepta. Si el titular se retira antes, mostrar hueco de cobertura. Si alguien edita una versión vencida, actualizar antes de repetir.
- **Prueba / evidencia:** Probar acepta, rechaza, vence y confirmaciones simultáneas; un único responsable confirmado cuando la regla exige uno.

#### HU-20 · P0
Como pastor quiero ver solo las excepciones que requieren mi intervención.

- **Aceptación:** Un reemplazo resuelto por el coordinador no escala. Una excepción no resuelta llega una vez al responsable de escalamiento acordado con motivo operativo y plazo.
- **Prueba / evidencia:** Probar resuelta, vencida, reabierta y repetición; no escalar todo por defecto.

#### HU-21 · P1
Como pastor o responsable quiero proteger bloques personales sin explicar por qué.

- **Aceptación:** El equipo autorizado ve «no disponible» sin motivo; la agenda pública no revela el bloque. Toda excepción autorizada queda auditada.
- **Prueba / evidencia:** Probar API, búsqueda, alertas y exportación con usuario público y coordinador.

#### HU-22 · P1
Como pastor quiero dejar cobertura durante una ausencia.

- **Aceptación:** Un suplente autorizado tiene alcance y fecha de término, sin heredar acceso pastoral privado; al vencer recupera sus alcances previos.
- **Prueba / evidencia:** Probar inicio, vencimiento y revocación anticipada.

### F. Comunicación y agenda pública

#### HU-23 · P0
Como visitante quiero consultar la semana o mes de mi congregación y compartir el enlace correcto.

- **Aceptación:** Abrir un enlace de semana y congregación reproduce la selección y entrega exclusivamente lo publicado.
- **Prueba / evidencia:** Probar recarga directa, cambio de vista y retorno a la semana del 21–27 de diciembre con fixtures.

#### HU-24 · P0
Como publicador quiero revisar exactamente qué información verá la congregación.

- **Aceptación:** La vista previa muestra los mismos campos que la publicación. Un borrador o una confirmación todavía no publicada no altera la versión vigente.
- **Prueba / evidencia:** Probar permiso de publicación, versión simultánea, retiro explícito y previsualización sin campos privados.

#### HU-25 · P1
Como miembro quiero un PDF o PNG que coincida con la agenda publicada.

- **Aceptación:** El archivo muestra la misma versión, filtro, fecha y campos públicos que el enlace; si no se puede generar, el error es visible.
- **Prueba / evidencia:** Comparar datos y revisar legibilidad en móvil; probar que no incluye privados ni recursos accesibles por una URL compartida indebidamente.

#### HU-26 · P1
Como responsable quiero que me avisen solo de lo que me afecta.

- **Aceptación:** Confirmaciones, cambios y cancelaciones avisan a afectados según preferencia; un reintento no duplica y las horas silenciosas se respetan salvo regla acordada.
- **Prueba / evidencia:** Probar destinatarios, reintentos, fallo y reenvío controlado; no enviar información pastoral sensible.

#### HU-27 · P1
Como coordinador quiero distinguir aviso pendiente de aviso entregado.

- **Aceptación:** Un fallo no se muestra como notificado; la aplicación conserva un estado y ofrece una salida manual autorizada.
- **Prueba / evidencia:** Simular fallo del proveedor; no enviar mensajes en pruebas.

#### HU-28 · P2
Como miembro quiero añadir una actividad pública a mi calendario sin compartir el resto de mis compromisos.

- **Aceptación:** La exportación incluye solo el evento público y su hora local; no lee un calendario personal sin permiso.
- **Prueba / evidencia:** Probar cambios de hora y no incluir datos internos.

### G. Acompañamiento y calidad de vida

#### HU-29 · P1
Como equipo pastoral quiero coordinar una solicitud de acompañamiento sin registrar el relato de la persona.

- **Aceptación:** Se crea una referencia privada con responsable, plazo y estado, sin motivos íntimos en campos libres ni en avisos. Si necesita una ficha sensible, queda fuera de esta versión.
- **Prueba / evidencia:** Probar visibilidad, exportación y cierre sin publicar datos; no modelar consejería clínica ni línea de emergencias.

#### HU-30 · P1
Como pastor quiero cerrar o reasignar un seguimiento sin que se pierda.

- **Aceptación:** Una reasignación identifica al nuevo responsable y conserva historial mínimo. Una solicitud vencida se deriva según la regla acordada; sigue visible hasta resolverla.
- **Prueba / evidencia:** Probar reasignación, rechazo, cierre y plazo; no usar IA para priorizar crisis.

#### HU-31 · P1
Como equipo quiero medir si se redujo la carga, no cuántos botones se pulsaron.

- **Aceptación:** El piloto registra minutos de coordinación del pastor y coordinador, interrupciones al pastor, compromisos sin cubrir y si se respetó el descanso, sin guardar motivos personales.
- **Prueba / evidencia:** Comparar semanas razonablemente similares y reconocer diferencias de carga; no vigilar personas.

#### HU-32 · P2
Como secretaría quiero que la IA prepare borradores solo cuando ahorre trabajo.

- **Aceptación:** Con fuentes autorizadas y mínimas, el agente propone sin asignar, publicar o enviar; una persona puede corregir, rechazar y ver qué fuente se usó.
- **Prueba / evidencia:** Comparar tarea manual con borrador en datos ficticios; si no ahorra tiempo o introduce errores, mantenerla apagada.

### H. Operación, accesibilidad y salida a producción

#### HU-33 · P0
Como usuario móvil quiero completar mis tareas sin depender del escritorio.

- **Aceptación:** Puedo consultar, aceptar y resolver un caso usando teclado o táctil, con controles legibles y estados claros; el color no es el único indicador.
- **Prueba / evidencia:** Prueba manual móvil, teclado y lectura de mensajes de error.

#### HU-34 · P1
Como usuario con mala conexión quiero saber si un cambio quedó guardado.

- **Aceptación:** Si la red falla no aparece confirmado; al repetir no duplica. El estado local no suplanta el publicado.
- **Prueba / evidencia:** Simular desconexión durante una operación y verificar el resultado al reconectar.

#### HU-35 · P0
Como administrador quiero restaurar datos si ocurre un incidente.

- **Aceptación:** Un respaldo autorizado se restaura en aislamiento, con accesos y versiones coherentes; nunca se copian secretos al repo.
- **Prueba / evidencia:** Prueba de restauración documentada; acordar cuánto dato y tiempo se puede perder antes de producción.

#### HU-36 · P1
Como responsable de datos quiero aplicar una política de conservación y rectificación.

- **Aceptación:** Solo personal autorizado corrige, elimina o anonimiza según la política aprobada; se controla el efecto en vistas y archivos exportables.
- **Prueba / evidencia:** Probar rectificación y expiración de datos ficticios; no asumir reglas legales ni eliminar producción en una prueba.

#### HU-37 · P0
Como responsable técnico quiero mantener separados pruebas y producción.

- **Aceptación:** Datos, cuentas de servicio, credenciales y avisos están separados. Una prueba no puede enviar avisos reales ni modificar la agenda publicada.
- **Prueba / evidencia:** Verificar configuración, controles de CI, rollback y datos sintéticos.

#### HU-38 · P0
Como responsable institucional quiero aprobar el cambio con evidencia reproducible.

- **Aceptación:** Cada cambio pasa revisión, pruebas automatizadas y validación del flujo en el móvil del rol correspondiente; hay un responsable de soporte y reversión.
- **Prueba / evidencia:** Acta de prueba, versión desplegada, evidencia y política de rollback; publicación solo con autorización.

## 5. Arquitectura y seguridad que se puedan comprobar

- **Conservar antes de migrar.** Si el proyecto original permite versionar, usar entornos aislados, persistir datos y aplicar permisos en servidor, evolucionarlo. Si falta una capacidad decisiva, documentar la brecha y evaluar migración. Si solo hay URL, el mapa público es referencia de comportamiento, no sustituto del código. No resolver la falta de acceso copiando datos desde la web.
- **Una fuente de verdad.** Lógica de agenda y asignaciones en servidor, almacenamiento persistente con relaciones y restricciones de consistencia, validación de entrada y control de concurrencia. Vista pública basada en una proyección de campos autorizados por publicación, no en todo el objeto privado oculto por CSS. Sincronizar filtros y fechas con exportaciones.
- **Acceso.** Proveedor de identidad y librerías mantenidas, no autenticador propio. Confirmar si admite TOTP compatible con Google Authenticator antes de elegir. Segundo factor para edición y administración; preferir factor resistente al phishing para administradores si está disponible. Los códigos TOTP no son resistentes al phishing. Ningún código, QR de enrolamiento o secreto en el navegador persistente, el repositorio, los logs o el chat del equipo.
- **Separación.** Permisos por acción, distrito y congregación con denegación por defecto. La vista pública no exige inicio de sesión. El equipo solo accede al mínimo necesario. Revisar permisos y filtrado en archivos, avisos y API; los avisos llevan una referencia, no detalles confidenciales. Si se retira un acceso, revisar también caché y enlaces de exportación existentes.
- **Operación.** Definir dueño institucional y encargado técnico, revisión de dependencias, alertas operativas, copias y prueba de restauración, inventario de datos, política de conservación, incidentes y desligamiento de cuentas. Registrar hechos de operación, no hábitos íntimos.
- **Referencias:** Google Authenticator: https://support.google.com/accounts/answer/1066447?hl=es · NIST autenticación: https://pages.nist.gov/800-63-4/sp800-63b.html · OWASP autorización: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html

## 6. Secuencia para construir la aplicación completa

| Entrega | Historias | Prueba de salida | Quién da el visto bueno |
|---|---|---|---|
| E0. Reproducir sin tocar producción | HU-01–03 | Copia aislada, inventario y regresión de agenda existente | Responsable técnico |
| E1. Núcleo seguro | HU-04–14, HU-23–24, HU-33, HU-35, HU-37–38 | Dos congregaciones ficticias con aislamiento; publicar sin revelar privados; restauración probada | Responsable técnico y coordinación |
| E2. Delegación y coordinación | HU-15–22, HU-25–27 | Reemplazo, rechazo, vencimiento, conflicto, aviso y publicación de un cambio de punta a punta | Coordinador local y pastor |
| E3. Acompañamiento y operación | HU-29–31, HU-34, HU-36 | Seguimiento mínimo privado, fallos de conexión, rectificación y piloto medido | Pastor y responsable de datos |
| E4. Opcionales | HU-28, HU-32 y cualquier módulo nuevo validado | Evidencia de un ahorro real frente al proceso manual | Equipo funcional |

**Dependencias transversales:** aplicar las pruebas del móvil y de privacidad desde E0; los permisos de E1 preceden a datos reales. Si una historia opcional no aporta, se elimina del alcance sin retrasar el núcleo.

## 7. Escenario de aceptación de extremo a extremo

**Semana ficticia en dos congregaciones.** Un responsable informa que no puede cubrir el sábado. Se abre un caso pendiente. Un coordinador de otra congregación intenta actuar y recibe denegación. El coordinador autorizado propone reemplazo; el primero rechaza, el segundo acepta. No se notifica al pastor si se resuelve en plazo. La vista pública no cambia hasta que un publicador autorizado publica la revisión. Abrir el enlace y un archivo de esa revisión muestra el mismo turno vigente; no aparecen datos privados. Probar la variante vencida: queda sin cobertura y se genera una sola excepción. Probar recuperación de cuenta y reintento sin duplicados.

**Definición de hecho:** criterio aprobado → cambio versionado → prueba que confirma la regla y su caso negativo → verificación del flujo real de usuario en un entorno aislado → revisión técnica/funcional → salida reversible. Registrar comando, código de salida, artefacto y limitación. Ningún «pasó» sin salida verificable. Ningún «sirve» sin uso observado.

**Piloto operativo:** observar una semana base y dos semanas en una congregación con autorización. Documentar número y complejidad de compromisos. Comparar minutos de coordinación por rol, mensajes/interrupciones que llegan al pastor, compromisos sin cubrir, y bloques de descanso respetados sin registrar sus motivos. Acordar umbrales antes de comenzar. No expandir por estética o uso bruto: expandir si baja la carga sin empeorar cobertura ni trasladar el esfuerzo al equipo. Revisar los casos perdidos y decidir qué quitar, ajustar o mantener.

## 8. Prompt maestro de CLI para construir por entregas

```text
Actúa como equipo de PastoralIA. Usa esta especificación como propuesta de producto y el repositorio autorizado como evidencia del estado actual. No uses un enlace público como acceso de edición. No publiques, borres datos, cambies permisos de producción ni uses secretos o registros pastorales reales. Trabaja en una copia aislada y con datos ficticios.

Primero entrega docs/as-is.md: qué existe y cómo se comprobó, qué no funciona, qué está pendiente y qué conviene conservar. Mapea las historias por ID a rutas, responsables y decisiones. No elijas migración o proveedor sin demostrar la brecha real. Si no hay acceso a código o falta una decisión de permisos, registra el bloqueo y continúa las pruebas independientes que sí se pueden hacer.

Después toma UNA entrega en el orden E0 a E4. Para cada historia, escribe el criterio y la prueba antes de codificar. Compara conservar, corregir o construir. Implementa el cambio mínimo que cumpla la historia sin romper el flujo actual; quien revisa debe poder refutarlo con un caso negativo. Usa matriz de permisos de servidor, pruebas sintéticas y el móvil como entrada principal. No agregues módulos fuera de alcance.

Al cerrar: ID | comportamiento anterior | cambio | comando y código de salida | evidencia | límite | responsable de validar. Marca qué se probó técnicamente y qué necesita aprobación o piloto. No avances a la siguiente entrega si fallan seguridad, recuperación, privacidad o las pruebas de regresión.
```
