# LUXUR Ops

App de operaciones de LUXUR Jeans (Medellín): contenido, producción, insumos, bodega, envíos y
analítica, para un equipo de seis personas que la usa de pie, desde el celular. Vive en
**ops.luxurjeans.com** (Netlify) y como app iOS (Capacitor, carga la misma URL).

Este archivo es la verdad operativa del proyecto. Si algo aquí contradice el código, el código
está desactualizado o este archivo lo está: arreglar uno de los dos en el mismo cambio.

## Cómo está hecho

- **Front**: HTML + CSS + JavaScript sin framework ni build, con módulos ES. `index.html` es el
  hub (Inicio, Marketing, Producción, Inventario, Tienda, Envíos, Analytics): trae el HTML, el Inicio, el login
  y los calendarios; cada sección vive en `assets/<seccion>.js` y todas comparten `assets/core.js`
  (cliente de Supabase, formatos, equipo y permisos, y el estado común `app`: user, catalog,
  pipeline, batches, suppliers). Las demás páginas son independientes (ver `DESIGN-SYSTEM.md`).
- **Datos**: Supabase, proyecto `nrpgtlcdvtesjbxpkxha`. Postgres con RLS, vistas como fuente de
  verdad, pg_cron + pg_net para los refrescos, edge functions en Deno. Esquema en `docs/SCHEMA.md`.
- **Fuentes externas**: Shopify Admin API (tienda `luxurunited.myshopify.com`, COP sin decimales),
  Envíoclick (webhook + consulta), APNs (push iOS), Meta Ads solo desde skills de Claude.
- **Deploy**: push a `main` → Netlify publica (cola de hasta ~15 min, no hay build). GitHub
  Actions corre `tests/smoke.mjs` en cada push y PR; la regla es trabajar en rama, abrir PR y
  mezclar con el check en verde. Ver `docs/DECISIONS.md`.

```
index.html              hub: HTML, Inicio, login, calendarios (≈120 KB)
assets/                 index.css · core.js · nav.js · produccion · insumos · plan-compra · bodega (inventario)
                        caja (tienda: caja, transferencias, saldos, pendientes)
                        envios · fashionalytics · analytics · tienda-stats · trimestre · lanzamientos
                        matutino (resumen de las 5 am, uno por persona, permiso 'resumen'; es la
                        pantalla con la que abre la app para quien lo tiene)
calendars/calendar.html semana de contenido (día/semana, piezas, aprobación)
bodega.html             bodega en 3D: cajas bodega → tienda y su recepción (escribe en inv_moves)
coleccion.html          Atelier: referencias y órdenes de colección (permiso 'collection')
supplier.html           portal del proveedor por token (sin login)
tienda.html             contador y meta diaria de la tienda física (por token)
ruleta/sellos/cartas    juegos y fidelización de clientas (públicos, por token/celular)
supabase/functions/     edge functions versionadas (las que no están aquí viven solo desplegadas)
supabase/sql/           SQL aplicado, documentado por tema (vistas, insumos, seguridad, permisos…)
tests/                  prueba de humo con Supabase simulado
docs/                   SCHEMA.md (datos) · DECISIONS.md (por qué)
```

## Reglas que no se negocian

1. **Las vistas son la verdad.** Stock de tienda y bodega = `inv_stock`; por talla con Shopify al
   lado = `inv_por_talla`; qué está en producción = `pipeline_abierto`; cuánto insumo hay y falta =
   `supply_stock` / `supply_balance`; cómo va una semana = `calendar_week_stats`; si los datos
   están frescos = `sync_health`. El front no recalcula lo que una vista ya dice.
2. **Permisos como datos.** Todo sale de `team_members` (`role`, `can_approve`, `perms`,
   `aliases`, `active`). En el front solo existen `team.me`, `team.list`, `canonicalEmail()` y
   `hasPerm()` (en `core.js`).
   Prohibido escribir correos en el código. Dar acceso = una fila; quitarlo = `active = false`.
3. **Lo que escribe datos de sistema corre como service role.** Los `rpc_update_*` /
   `rpc_upsert_*` no son ejecutables por `anon` ni `authenticated`. La app escribe solo en tablas
   operativas bajo RLS (`is_team_member()`).
4. **Ciclo de vida automático.** `lifecycle_tick()` corre a diario: semanas con más de 7 días de
   terminadas → `closed`; pipeline pendiente con más de 60 días de atraso → `vencido` (se reabre
   o cancela desde el Tablero); lotes sin pendientes → `closed_at`. Nada se borra.
5. **Insumos.** Necesidad por proveedor = Σ cantidad × `per_jean` sobre `pipeline_abierto` no
   vencido y sin consumir. Garras solo aplican a la referencia que las lleva (`garra_id`); taches
   solo a Createxa y van 2 por jean. El consumo se registra solo al llegar a proceso/lavandería/
   terminación/entrega o al marcar `llego`.
6. **Inventario (modelo de Isa).** Tienda y bodega son cada una un libro propio: `inv_moves`
   (cabecera: ingreso, salida, venta, traslado, ajuste) + `inv_lines` (±unidades por producto ×
   talla × ubicación). Shopify Medellín (`medellin_stock`, foto cada 30 min) solo se compara
   ("vs Shopify") y sugiere qué subir. Las ventas POS de Medellín se descuentan solas
   (`venta-pos-AAAA-MM-DD`, cada 15 min); los pedidos web se descuentan en "Por revisar" con id
   `pedido-web-N`, que impide descontarlos dos veces. Deshacer = `anulado_at`; editar = líneas
   viejas con `replaced_at`. Un conteo genera un ajuste, nunca sobreescribe. Caja y transferencias
   piden el permiso `caja`. Los archivados no se muestran nunca en las listas.
7. **Supabase por MCP: sin `drop`.** Las sentencias con `drop` (y `apply_migration`) piden una
   confirmación que no llega a pantalla y se quedan colgadas. Usar `create or replace`, `alter …
   add column if not exists`, `revoke`/`grant`, una sentencia lógica por llamada. Lo aplicado se
   copia a `supabase/sql/<tema>.sql` en el mismo commit.
8. **Al revocar permisos de una función, revocar también `from public`**: las funciones nacen con
   EXECUTE para PUBLIC y revocar solo a `anon` no cambia nada.
9. **Las consultoras externas no deben ver Fashionalytics ni FOLD.** Cuidado con capturas,
   enlaces y lo que se comparte en reuniones.
10. **Prueba de humo antes de publicar.** `npm test` abre cada página y sección con Supabase simulado y
    falla con cualquier error de JavaScript. Si se agrega una página, se agrega a `tests/smoke.mjs`.

## Datos vivos y refrescos (pg_cron → `sync_call` → edge function → `sync_runs`)

| Trabajo | Cada | Escribe |
|---|---|---|
| refresh-shopify | 30 min | `shopify_catalog`, `pos_daily`, `online_daily`, `avisame_requests`, `calendars.shopify_data` |
| refresh-medellin (bodega-shopify snapshot) | 30 min | `medellin_stock` |
| inv-shopify (sync) | 15 min | `shop_orders` (3 días) y ventas POS de hoy y ayer en `inv_moves` |
| inv-catalogo (inv-shopify catalogo) | 5:20 am | `inv_products.product_gid` y `archivado` |
| refresh-logistics | 15 min | `shipments` (Shopify + Envíoclick) |
| refresh-channels | 1 h | `sales_channel_daily` |
| refresh-demand | 6 h | `product_intent`, `store_funnel_daily`, `store_searches` |
| inventory-alerts | 6× día | push a leads, `inventory_alerts_sent` |
| inv-subir-alertas | 15 min | push a quien tenga el permiso `subir` cuando una talla se acaba en tienda y hay en bodega; `inv_subir_avisos` |
| daily-piece-digest | 7 am y 5 pm | push al equipo |
| lifecycle-daily | 6:10 am | estados finales (regla 4) |
| sync-collect | 5 min | cierra `sync_runs` con la respuesta HTTP |

`sync_health` marca `stale` cuando el último éxito o el dato más nuevo supera 2× el intervalo
+ 10 min. El Inicio lo muestra en la píldora de sincronización.

## Convenciones de producto

- Idioma: español, copy de marca en Spanglish. Fechas y horas en Bogotá.
- Formatos de contenido siempre explícitos: Post, Post carrusel, Reel, Stories, TikTok, Email,
  WhatsApp. Cada día de la semana tiene contenido; no hay días vacíos.
- Inventario por talla con semáforo: verde > 5, amarillo 1–5, rojo ≤ 0.
- Moneda COP sin decimales (`$219,000`). Siempre con la foto del jean cuando hay producto.
- Semana de contenido: LUN/MIÉ/VIE fuertes (Post + Reel + Stories), MAR/JUE complementarios,
  SÁB cross-sell en stories, DOM recap. Al generar, primero data fresca de Shopify.

## Qué sigue (estructural)

- Terminar de partir `index.html`: falta sacar el Inicio (brief, aprobaciones, avísame, pagos) y
  los calendarios a módulos, y que `bodega.html`/`calendar.html` usen `core.js` y `index.css`.
- Mover lo que no es LUXUR Ops (portal, pc, ruleta, sellos, cartas, wallet) a esquemas propios.
- Borrar `allowed_emails` y las funciones `portal_*` sin dueño cuando haya ventana con confirmación.
