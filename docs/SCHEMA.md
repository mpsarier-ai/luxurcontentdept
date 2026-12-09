# Esquema de datos · LUXUR Ops

Proyecto Supabase `nrpgtlcdvtesjbxpkxha`, esquema `public`. Esta es la foto del 9 de diciembre
de 2026. Cada bloque dice **quién escribe** y **quién lee**, porque esa es la pregunta que
importa cuando algo se ve raro. El SQL aplicado por tema está en `supabase/sql/`.

Convenciones: RLS activo en todo; la app entra como `authenticated` y pasa por
`is_team_member()`; las edge functions entran como `service_role`; `anon` solo llega a las
funciones por token. Fechas en UTC en la base, Bogotá en pantalla.

---

## Equipo y acceso

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `team_members` | email (pk), name, role (`lead`, `designer`, `producer`, `media_buyer`, `crm_ecommerce`, `viewer`), focus, color, can_approve, **aliases[]**, **perms[]**, **active** | a mano (SQL) | app, edge functions, RLS |
| `allowed_emails` | legado; ya no lo lee nadie | — | — (borrar cuando haya ventana) |
| `push_tokens` | device_token por user_email (iOS) | app | daily-piece-digest, inventory-alerts |
| `agent_keys`, `agent_action_log` | llaves del MCP `luxur-mcp` (hash) y su bitácora | luxur-mcp | luxur-mcp |

Funciones: `team_me()` → mi fila; `has_perm(p)`; `is_team_member()`; `is_collection_viewer()`
(= `has_perm('collection')`). Ver `supabase/sql/permisos.sql`.

## Contenido (Marketing)

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `calendars` | semana: id texto (`semana50-dic8-14`), week_number, start/end_date, status (`draft`/`active`/`closed`/`archived`), featured_products, shopify_data (jsonb que llena refresh-shopify), closed_at | app, lifecycle_tick, refresh-shopify | app, calendar.html, luxur-mcp |
| `calendar_pieces` | pieza: day (`Lun 8`), type, color (`push`/`launch`/`cross`/`preorden`/`recap`/`admin`), title, description, assignee (email), status (`pendiente`/`listo`), approved, approved_by, platform, image_url (video final), ref_url, product_gid, position | app, calendar.html, luxur-mcp | todos |
| `calendar_fields` | campos libres por semana (field_id, value) | calendar.html | calendar.html |
| `calendar_comments` | comentarios por pieza | calendar.html, luxur-mcp | calendar.html |
| **vista `calendar_week_stats`** | por semana: total, listas, aprobadas, por_aprobar, sin_dueno | — | app (tarjetas de semana) |
| `launches`, `launch_ads`, `launch_tasks` | lanzamientos, pauta por lanzamiento (creative_by/upload_by), tareas por categoría | app | app, luxur-mcp |
| `plan_actions` | plan comercial por mes y canal (owner, kpi, status) | app | app, luxur-mcp |
| `email_task_log` | correos programados (template, segmento, estado) | notify-email-task | app |

Triggers: `notify_piece_change_webhook` → edge `notify-piece-change` (push cuando cambia una pieza).

## Producción

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `suppliers` | proveedor: name, token (portal), phone, contact_name, flow_type, stage_days, default_unit_cost | app | app, supplier.html (por token) |
| `production_batches` | lote: supplier_id, name, total_quantity, tentative_date, batch_stage, batch_stage_history, unit_cost, closed_at | app, supplier.html | app |
| `product_pipeline` | referencia en producción: product_name, product_gid, entry_type, category, stage (`pre`→`corte`→`confeccion`→`proceso`→`lavanderia`→`terminacion`→`entrega`), status (`pendiente`/`llego`/`cancelado`/`vencido`), quantity, size_curve, tentative_date(_end), original_date, photo_date, supplier_id, batch_id, design_name, unit_cost, photo_url, **garra_id**, stage_history, updated_at, status_changed_at | app, supplier.html, luxur-mcp, lifecycle_tick | app, insumos |
| **vista `pipeline_abierto`** | pipeline pendiente + batch_name, batch_stage, insumos_consumidos, dias_atraso, vencida (> 30 días tarde) | — | app, supply_balance |
| `collection_refs`, `collection_orders` | Atelier: referencias de colección (cod, fit, tela, costos, fotos) y órdenes | coleccion.html | coleccion.html |

Triggers: `touch_pipeline` (updated_at, status_changed_at), `pipeline_set_category`,
`supply_consume_on_progress`, `supply_consume_on_batch_progress`,
`notify_production_change_webhook` → edge `notify-production-change`.

## Insumos

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `supply_items` | insumo: kind (`garra`/`boton`/`tache`/`etiqueta`/`marquilla`), name, photo_url, per_jean, only_supplier_id, reorder_point, vendor, vendor_phone, lead_days, min_order, unit_cost, active | app | app |
| `supply_moves` | libro mayor: kind (`compra`/`entrega`/`devolucion`/`consumo`/`ajuste`), qty, supplier_id, pipeline_id, note, created_by. Único: un `consumo` por (item, pipeline) | app, triggers | vistas |
| **vista `supply_stock`** | en_luxur por insumo (compras + devoluciones − entregas ± ajustes) | — | app |
| **vista `supply_balance`** | por insumo × proveedor: entregado, devuelto, consumido, tiene, necesita, refs, falta | — | app |

Regla: necesita = Σ quantity × per_jean sobre `pipeline_abierto` del proveedor, no vencido y sin
consumo; garras solo donde `garra_id` = item; taches solo Createxa (`only_supplier_id`), 2/jean.

## Bodega (casa y tienda)

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `bodega_moves` | libro mayor de la casa: kind (`recepcion`/`traslado`/`devolucion`/`ajuste`), product_gid, size, qty, from_loc/to_loc (`casa`/`tienda`/`proveedor`/`conteo`), batch_name, shopify_synced, created_by | app, bodega.html | vistas |
| `bodega_transfers` | traslado casa→tienda con lines[], status, received_at/by, received_lines | app, bodega.html | bodega.html |
| `medellin_stock` | foto de Shopify Medellín por (product_gid, size): available, title, image | bodega-shopify (snapshot, 30 min) | vista |
| **vista `bodega_stock`** | en_casa por producto y talla | — | app, bodega.html |
| **vista `bodega_casa_tienda`** | medellin, casa, tienda (= medellin − casa), foto | — | app (Cantidades) |

## Ventas, demanda y analítica

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `shopify_catalog` | una fila (id 1) con products[] enriquecido: stock por talla, ventas 7/30/90 d, precio, costo, imagen | refresh-shopify (`rpc_update_catalog`) | app, calendar.html, inventory-alerts |
| `pos_daily`, `online_daily` | ventas por día (POS y web; online con sessions) | refresh-shopify | app |
| `sales_channel_daily` | venta neta sin IVA por día y canal (`tienda`/`online`/`whatsapp`/`falabella`) | refresh-channels | app, luxur-mcp |
| `budget_daily`, `budget_settings` | presupuesto por día y canal; parámetros del modelo | app | app, luxur-mcp |
| `demand_plan` | plan de demanda por categoría (versionado, is_current) | app | app |
| `product_intent` | por handle: sesiones, carritos, checkouts, compras (30 d, 7 d, 30 d previos) | refresh-demand | app, luxur-mcp |
| `store_funnel_daily`, `store_searches` | embudo diario de la tienda online y búsquedas 30 d | refresh-demand | app |
| `avisame_requests` | clientas con tag `avisame:<handle>` + tallas; notified_at, resolved_at | refresh-shopify | app, luxur-mcp |
| `inventory_alerts_sent` | dedupe de alertas push (24 h) | inventory-alerts | inventory-alerts |
| `store_daily`, `store_events`, `store_settings` | contador físico de la tienda (visitantes, eventos, token) | tienda.html (por token) | app |

## Envíos

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `shipments` | un renglón por pedido pagado con envío: customer_name, city, step (−1 novedad, 1 guía, 2 camino, 3 reparto, 4 entregado, 5 devuelto), status_label, events[], eta, delivered_at, incidence, resolved_note | refresh-logistics (`rpc_upsert_shipments`), app (resolver), luxur-mcp | app |
| `shipment_tracking`, `shipment_webhook_log` | webhook de Envíoclick por guía y su log crudo | envioclick-webhook | refresh-logistics |
| `integration_secrets` | llaves de terceros (Envíoclick) | a mano | edge functions |

## Observabilidad

| Objeto | Qué guarda | Escribe | Lee |
|---|---|---|---|
| `sync_expectations` | por job: every_minutes, source_table, ts_column, label | a mano | vista |
| `sync_runs` | cada disparo: job, request_id (pg_net), started/finished, status_code, ok, detail | `sync_call()`, `sync_collect()`, lifecycle | vista, app |
| **vista `sync_health`** | por job: último run, último éxito, fails_24h, data_updated_at, stale | — | app (píldora del Inicio) |

Cron (`cron.job`): refresh-shopify */30 · refresh-medellin 12,42 · refresh-logistics cada 15 ·
refresh-channels :05 · refresh-demand cada 6 h · inventory-alerts 6×/día · daily-piece-digest
7 am y 5 pm · lifecycle-daily 6:10 am · sync-collect */5. Todos pasan por `sync_call(job, url,
body, timeout)`.

## Fuera de LUXUR Ops (comparten proyecto, no pertenecen a la app)

`portal_*` (portal de clientes de consultoría), `pc_*` (contador de aforo), `ruleta_*`,
`sellos_*`, `cartas_*`, `wallet_registrations` (juegos y fidelización). Tienen sus propias
funciones por token/código y no tocan `team_members`. La decisión de separarlos está en
`DECISIONS.md`.

## Funciones RPC y quién puede ejecutarlas

| Grupo | Funciones | Ejecuta |
|---|---|---|
| Escritura de sistema | `rpc_update_catalog`, `rpc_update_pos_daily`, `rpc_update_online_daily`, `rpc_update_shopify_data`, `rpc_update_sales_channel_daily`, `rpc_upsert_shipments`, `rpc_upsert_avisame`, `rpc_upsert_product_intent`, `rpc_upsert_store_funnel`, `rpc_replace_store_searches`, `rpc_get_active_calendars`, `lifecycle_tick`, `sync_call`, `sync_collect` | solo `service_role` |
| Equipo | `team_me`, `has_perm`, `table_max_ts`, `pc_history` | `authenticated` |
| Por token (público) | `advance_*_by_token`, `get_*_by_token`, `advance_batch_stage`, `store_*`, `ruleta_*`, `sellos_*`, `cartas_play`, `portal_*` | `anon` |
| Triggers | `touch_pipeline`, `pipeline_set_category`, `supply_consume_*`, `notify_*_webhook`, `sellos_trg_avisar` | nadie por API (disparan solos) |
