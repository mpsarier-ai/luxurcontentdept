# Decisiones · LUXUR Ops

Por qué las cosas son como son. Una entrada por decisión, con fecha, lo que se decidió, lo que
se descartó y qué la haría cambiar. Si vas a deshacer una, agrega la entrada nueva; no borres
la vieja.

---

## 2026-12 · Resumen matutino por persona, y como inicio de la app

**Decisión.** El resumen deja de ser solo de MP. La lectura vive en `resumen_personal`, una fila por
día y por correo, y cada persona con el permiso `resumen` lee únicamente la suya (RLS por dueño). La
escribe la tarea programada del Claude de cada quien, con su propio correo y agenda. Quien tiene el
permiso abre la app directo en su resumen; el botón Inicio lleva al hub de siempre.

**Por qué.** Isa necesita el suyo, con su correo y el de la tienda, y un resumen trae correo y agenda:
no puede ser una fila compartida. Las cifras siguen calculándose en vivo, iguales para las dos.

**Descartado.** Una columna `email` en `resumen_matutino` (su llave es el día, y cambiarla pide un
`drop`, regla 7) y que un solo Claude escriba el resumen de las dos (no puede leer el correo ajeno).

## 2026-12 · Aviso de "hay que subir"

**Decisión.** `inv-subir-alertas` corre cada 15 min y manda una notificación cuando una talla se
acaba en tienda y hay en bodega, a quien tenga el permiso `subir`. Un aviso por talla; se rearma
cuando la talla vuelve a tener unidades en tienda.

**Por qué.** La pestaña Subir ya lo mostraba, pero había que entrar a mirar. La condición sale de
`inv_por_talla`, la misma vista del inventario.

## 2026-12 · Resumen matutino dentro de Ops

**Decisión.** El resumen de las 5 am deja de ser un archivo suelto y vive en `#matutino`, con las
tarjetas de Analytics. Las cifras se calculan en vivo en la app, sobre días cerrados; la tarea de
Claude solo escribe la lectura (titular, 3 decisiones, agenda, correo) en `resumen_matutino`.

**Por qué.** Si la tarea falla un día, las cifras igual están y la pantalla lo dice. Y una cifra
nunca puede decir algo distinto en el resumen y en Analytics, porque sale del mismo sitio.

**Quién lo ve.** Trae agenda y correo de MP: permiso nuevo `resumen`, aplicado por RLS y no solo
escondiendo el botón.

**Descartado.** Guardar también las cifras en la tabla (dos verdades) y un endpoint propio.

## 2026-12 · Inventario con el modelo de Isa: tienda y bodega, cada una su libro

**Contexto.** Ops llevaba la casa como libro mayor y calculaba la tienda como Shopify Medellín −
casa. Isa, mientras tanto, manejaba el inventario real en su propia app (base + movimientos por
ubicación, ventas POS descontadas de noche, "por revisar", caja y pendientes). Había dos verdades.

**Decisión.** Una sola app: Ops adopta el modelo de Isa y ella deja la suya. Tienda y bodega son
libros propios (`inv_moves` + `inv_lines`); Shopify solo se compara. Las ventas POS se rehacen cada
15 min (no de noche) con un hash que evita reescribir si nada cambió. Los pedidos web se descuentan
con id `pedido-web-N` para que no se descuenten dos veces. El asistente es por reglas con tarjeta
de confirmación, no un modelo de lenguaje: nada se guarda sin que alguien toque Confirmar.

**Migración.** Todo lo anterior al conteo del 29/11 entra como un saldo por talla y ubicación;
los 119 movimientos posteriores, con detalle. Se verificó talla por talla: 0 diferencias (tienda
533, bodega 952). El paquete viajó cifrado por el MCP; nunca por el repo, que es público.

**Pendiente.** La app de Shopify de Ops no tiene `read_returns`, así que los cambios se leen de
`cantidad_actual`. La hoja de Drive de la tienda no está compartida con nada que Ops pueda leer.

## 2026-12 · Las vistas de Postgres son la única fuente de verdad

**Decisión.** Todo cálculo que dos pantallas puedan responder distinto vive en una vista:
`bodega_stock`, `bodega_casa_tienda`, `pipeline_abierto`, `supply_stock`, `supply_balance`,
`calendar_week_stats`, `sync_health`. El front las lee y pinta; no suma ni filtra de nuevo.

**Descartado.** Seguir calculando en JavaScript con los mismos `reduce` repetidos en
`index.html` y `bodega.html`: ya habían divergido (el stock de casa daba distinto en el hub y
en el 3D).

**Cambiaría si…** una vista se vuelve lenta con el volumen. Entonces se materializa y se
refresca por cron, pero sigue siendo la verdad.

## 2026-12 · Ciclo de vida con estados finales y cierre automático

**Decisión.** `calendars.status` termina en `closed`/`archived`; `product_pipeline.status`
en `llego`/`cancelado`/`vencido`; `production_batches.closed_at`. `lifecycle_tick()` corre a
diario y cierra lo que ya pasó (semanas con 7 días de terminadas, pipeline con 60 días de
atraso, lotes sin pendientes). Nada se borra; `vencido` se reabre o cancela desde el Tablero.

**Descartado.** Dejar que la persona cierre a mano: 28 semanas y 49 referencias atrasadas se
acumularon porque nadie lo hace. Borrar: pierde historia y rompe referencias.

**Cambiaría si…** el negocio necesita otros plazos. Son constantes al inicio de
`lifecycle_tick()`.

## 2026-12 · Lo que escribe datos de sistema corre como service role

**Decisión.** Los `rpc_update_*`/`rpc_upsert_*` son ejecutables solo por `service_role`.
`refresh-shopify` y `refresh-demand` pasaron a usar `SUPABASE_SERVICE_ROLE_KEY`. Las funciones
de trigger no son ejecutables por la API. Siempre `revoke … from public` además de `anon`.

**Descartado.** Confiar en que "nadie conoce el nombre del RPC": la anon key está en el HTML,
cualquiera podía reescribir el catálogo.

**Pendiente.** `portal_*` y `pc_*` siguen abiertas para `anon` porque no sabemos desde dónde se
llaman (no están en este repo). Ubicar al llamador antes de revocar.

## 2026-12 · Permisos como datos en `team_members`

**Decisión.** `team_members` tiene `aliases`, `perms` y `active`. `team_me()` y `has_perm(p)`
son las únicas puertas. En el front: `ME`, `TEAM`, `canonicalEmail()`, `hasPerm()`.
`is_team_member()` e `is_collection_viewer()` leen la misma tabla.

**Descartado.** Listas de correos en el código (`EMAIL_ALIASES`, `LAUNCH_OWNERS`,
`PAYMENTS_VIEWERS`, `ALLOWED`, los tres correos dentro de `is_collection_viewer`) y la tabla
paralela `allowed_emails`. Cada vez que alguien entraba con otro correo había que tocar cuatro
archivos y una función.

**Nota.** La cuenta de la tienda (`luxurunitedboutique@gmail.com`) quedó como `viewer` para no
perder acceso; los selectores de responsable ya excluyen `viewer`.

## 2026-12 · Observabilidad: `sync_runs` + `sync_health`

**Decisión.** Cada cron pasa por `sync_call()`, que registra el disparo; `sync_collect()`
recoge la respuesta de `net._http_response` cada 5 min; `sync_health` cruza con el dato más
nuevo de la tabla destino y marca `stale`. El Inicio lo muestra.

**Descartado.** Mirar los logs de edge functions a mano cuando "los números se ven viejos".
Nadie lo hacía.

## 2026-12 · Prueba de humo en CI; Netlify sigue publicando `main`

**Decisión.** `tests/smoke.mjs` abre cada página con Supabase simulado (`tests/mock-supabase.js`)
y falla con cualquier error de JavaScript. Corre en GitHub Actions en cada push y PR. **Regla de
trabajo:** rama → PR → check en verde → merge. Netlify publica `main` sin build.

**Descartado.** Mover el deploy a la Action para bloquear publicaciones rotas: duplica lo que
Netlify ya hace bien y agrega un secreto más que cuidar. Si alguien mezcla con el check en
rojo, el problema es de proceso, no de herramienta.

**Qué no cubre.** Datos reales, Shopify, estilos. La prueba dice "no se rompió", no "quedó bonito".

## 2026-12 · Supabase por MCP: sin `drop`, sin `apply_migration`

**Decisión.** Desde esta sesión de Claude, las sentencias que piden confirmación (`drop`,
`apply_migration`) se quedan colgadas porque el diálogo nunca llega a pantalla. Se usa
`create or replace`, `add column if not exists`, `revoke`/`grant`, una sentencia lógica por
llamada, y el SQL se copia a `supabase/sql/<tema>.sql` en el mismo commit.

**Consecuencia.** Hay objetos legados sin borrar (`allowed_emails`, versiones viejas de
funciones). Se limpian desde el panel de Supabase cuando haya ventana.

## 2026-12 · Separar lo que no es LUXUR Ops: primero esquemas, después proyectos

**Decisión.** `portal_*`, `pc_*`, `ruleta_*`, `sellos_*`, `cartas_*` y `wallet_*` comparten el
proyecto porque comparten dominio, llaves y cron. El plan es moverlos a esquemas propios
(`portal`, `juegos`) con sus propias políticas y, solo si alguno crece o lo usa un tercero, a un
proyecto aparte.

**Descartado por ahora.** Un proyecto por cosa: multiplica llaves, URLs y costos para seis
personas.

## 2026-12 · Partir el monolito `index.html`

**Decisión.** `index.html` pasó de 508 KB con un módulo de ~7.700 líneas a ~120 KB. Salieron:
`assets/index.css` (estilos), `assets/core.js` (Supabase con gancho de pruebas, formatos,
equipo/permisos y el estado común `app`), `nav.js`, y un módulo por sección con su propio estado:
`produccion`, `insumos`, `plan-compra`, `bodega`, `envios`, `fashionalytics`, `analytics`,
`tienda-stats`, `trimestre`, `lanzamientos`. Lo que una sección necesita de otra se importa
explícito; los avisos entre secciones van por suscripción (`onShipmentsChanged`,
`onCatalogLoaded`), no por llamadas a funciones globales.

**Cómo se hizo.** Una sección por commit, siete tajadas, con `npm test` en verde entre cada una y
chequeos que exigen que cada sección pinte sus tarjetas, no solo que cargue.

**Falta.** Inicio (brief, aprobaciones, avísame, pagos, hero), calendarios y login siguen en
`index.html`. `bodega.html` y `calendar.html` todavía duplican cliente y CSS en vez de usar
`core.js` e `index.css`.

**Hallazgo y decisión (dic 2026).** La grilla mensual de lanzamientos, la lista de pauta por persona
y el modal "Nuevo lanzamiento" no tenían lugar en el HTML desde Q4. Se borraron (código, modal y
CSS). A un lanzamiento se entra desde el brief del Inicio; la ficha (fotos, contenido, pauta,
Shopify) sigue igual. Si vuelve a hacer falta una vista de calendario, se diseña nueva sobre Q4.

## 2026-10 · Sistema Q4 «Trimestre dorado»

**Decisión.** Poppins para todo (300 cifras, 600 etiquetas), Montserrat solo en el logo,
paleta papel/crema/rosa/tinta, sombras planas, un solo degradado (el hero), lenguaje
hero → rieles → hoja. Ver `DESIGN-SYSTEM.md`.

**Descartado.** Cormorant + Outfit + JetBrains Mono, sombras elevadas, barras laterales de
color en tarjetas, tablas a la vista, bullets y separadores "·".

## 2026-10 · Bodega en 3D como juego de traslados

**Decisión.** `bodega.html` modela la casa (una unidad de la casa real, sin carros) y la tienda
(el bloque de concreto LUXUR). Un traslado vuela cajas de la casa a la tienda y queda pendiente
hasta que alguien en tienda confirma la recepción; las diferencias generan ajustes, nunca
sobreescriben.

**Por qué.** Que mover inventario se sienta como mover cosas reales y que la confirmación sea
un gesto obvio, no un campo más.
