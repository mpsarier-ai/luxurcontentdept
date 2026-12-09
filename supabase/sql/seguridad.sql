-- LUXUR Ops · Seguridad en Supabase (diciembre 2026)
-- Documentación de lo aplicado en el proyecto nrpgtlcdvtesjbxpkxha. No es una migración
-- automática: se corrió por el MCP de Supabase, una sentencia lógica por llamada y sin `drop`
-- (las sentencias con drop piden una confirmación que nunca llega a la pantalla).
--
-- Principio: lo que escribe datos de sistema (catálogo, ventas por día, envíos, demanda) solo lo
-- ejecuta el service role desde las edge functions. La app (usuarias autenticadas) solo toca
-- las tablas operativas bajo RLS con is_team_member(). anon solo llega a las funciones por token
-- (proveedores, tienda, ruleta, sellos, cartas).

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Quién llama qué (inventario hecho el 2026-12-09)
-- ─────────────────────────────────────────────────────────────────────────────
-- Edge functions que escriben por RPC y la llave que usan:
--   refresh-shopify   → rpc_get_active_calendars, rpc_update_pos_daily, rpc_update_online_daily,
--                       rpc_update_catalog, rpc_upsert_avisame, rpc_update_shopify_data
--                       (v7: SUPABASE_SERVICE_ROLE_KEY; antes usaba la anon key)
--   refresh-demand    → rpc_upsert_product_intent, rpc_upsert_store_funnel, rpc_replace_store_searches
--                       (v3: SUPABASE_SERVICE_ROLE_KEY; antes usaba la anon key)
--   refresh-logistics → rpc_upsert_shipments (service role desde siempre)
--   refresh-channels  → rpc_update_sales_channel_daily (service role; ya estaba revocado para anon)
--   bodega-shopify, inventory-alerts, daily-piece-digest, luxur-mcp → service role, sin RPC de escritura
-- Frontend (index.html y páginas públicas) llama por RPC solo a:
--   pc_history (autenticado) · advance_*_by_token, get_*_by_token (supplier.html) · store_* (tienda.html)
--   ruleta_*, sellos_*, cartas_play (páginas públicas por token/celular)

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Revocaciones aplicadas
-- ─────────────────────────────────────────────────────────────────────────────
-- OJO: las funciones nacen con EXECUTE para PUBLIC ({=X}); revocar solo a anon/authenticated no
-- sirve de nada. Siempre revocar también `from public`.
-- Escritores de datos de sistema: solo service role.
revoke execute on function public.rpc_update_catalog(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_update_online_daily(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_update_pos_daily(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_update_shopify_data(text, jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_upsert_shipments(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_upsert_avisame(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_upsert_product_intent(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_upsert_store_funnel(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_replace_store_searches(jsonb) from public, anon, authenticated;
revoke execute on function public.rpc_get_active_calendars() from public, anon, authenticated;
-- (rpc_update_sales_channel_daily, lifecycle_tick, sync_call y sync_collect ya estaban revocadas.)

-- Funciones de trigger: nadie las llama por la API. Los triggers siguen disparando igual
-- (Postgres no revisa EXECUTE al disparar; se comprobó actualizando product_pipeline como authenticated).
revoke execute on function public.notify_piece_change_webhook() from public, anon, authenticated;
revoke execute on function public.notify_production_change_webhook() from public, anon, authenticated;
revoke execute on function public.sellos_trg_avisar() from public, anon, authenticated;
revoke execute on function public.supply_consume_on_progress() from public, anon, authenticated;
revoke execute on function public.supply_consume_on_batch_progress() from public, anon, authenticated;
revoke execute on function public.touch_pipeline() from public, anon, authenticated;
revoke execute on function public.pipeline_set_category() from public, anon, authenticated;

-- table_max_ts la usa la vista sync_health (security invoker) → authenticated la necesita; anon no.
revoke execute on function public.table_max_ts(text, text) from public, anon;
grant execute on function public.table_max_ts(text, text) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. search_path fijo en funciones que no lo tenían
-- ─────────────────────────────────────────────────────────────────────────────
alter function public.pipeline_set_category() set search_path = public;
alter function public.ruleta_label(text) set search_path = public;
alter function public.sellos_norm_cel(text) set search_path = public;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Pendiente / decisiones
-- ─────────────────────────────────────────────────────────────────────────────
-- · portal_* (auth con p_admin en texto) y pc_* no se tocaron: no sabemos desde dónde se llaman
--   (no están en este repo). Antes de revocar anon hay que ubicar a quien las llama.
-- · pg_net vive en el esquema public. Moverla (`alter extension pg_net set schema extensions`)
--   obliga a reescribir sync_call/sync_collect (search_path public, net). Se hace en una ventana aparte.
-- · Protección de contraseñas filtradas (Auth → Password security) está apagada: se activa en el
--   panel de Supabase, no por SQL.
-- · Políticas RLS con auth.uid()/auth.email() sin (select ...) en calendars y push_tokens:
--   rendimiento, no seguridad. Se corrigen al partir el monolito.
-- · Separación de lo que no es LUXUR Ops (portal, pc, ruleta, sellos, cartas, wallet): la decisión
--   documentada en docs/DECISIONS.md es moverlas a esquemas propios primero (portal., juegos.) y, si
--   crecen, a proyectos aparte. Hoy comparten proyecto porque comparten dominio y llaves.
