-- ═══ Vistas: la única verdad de los números. Las páginas leen de aquí, no recalculan. ═══
-- Todas con security_invoker: aplican las políticas RLS de las tablas de abajo (equipo).
--
-- bodega_stock          saldo de la casa por referencia y talla (libro bodega_moves)
-- bodega_casa_tienda    Shopify Medellín = casa + tienda; la tienda es Medellín menos la casa
-- pipeline_abierto      referencias pendientes con: insumos_consumidos (ya pasó proceso), dias_atraso, vencida (>30 días)
-- supply_stock          insumos en LUXUR por item
-- supply_balance        por insumo y taller: entregado, devuelto, consumido, tiene, necesita, falta
-- calendar_week_stats   por semana: total, listas, aprobadas, por_aprobar, sin_dueno
create or replace view public.bodega_stock with (security_invoker = true) as
 select product_gid, product_title, size,
   sum(case when to_loc = 'casa' then qty when from_loc = 'casa' then -qty else 0 end) as en_casa,
   max(created_at) as ultimo_movimiento
 from bodega_moves group by product_gid, product_title, size;
create or replace view public.bodega_casa_tienda with (security_invoker = true) as
 select m.product_gid, m.title, m.image, m.size, m.available as medellin, coalesce(b.en_casa,0)::int as casa,
   (m.available - coalesce(b.en_casa,0))::int as tienda, m.updated_at as foto_shopify
 from medellin_stock m left join bodega_stock b on b.product_gid = m.product_gid and b.size = m.size;
create or replace view public.pipeline_abierto with (security_invoker = true) as
 select p.*, b.name as batch_name, b.batch_stage,
   (coalesce(p.stage,'') = any(array['proceso','lavanderia','terminacion','entrega']) or coalesce(b.batch_stage,'') = any(array['proceso','lavanderia','terminacion','entrega'])) as insumos_consumidos,
   greatest(0, current_date - coalesce(p.tentative_date_end, p.tentative_date))::int as dias_atraso,
   (coalesce(p.tentative_date_end, p.tentative_date) < current_date - 30) as vencida
 from product_pipeline p left join production_batches b on b.id = p.batch_id
 where p.status = 'pendiente';
create or replace view public.supply_stock with (security_invoker = true) as
 select i.id as item_id, coalesce(sum(case when m.kind in ('compra','devolucion') then m.qty when m.kind = 'entrega' then -m.qty when m.kind = 'ajuste' then m.qty else 0 end),0)::int as en_luxur
 from supply_items i left join supply_moves m on m.item_id = i.id group by i.id;
create or replace view public.supply_balance with (security_invoker = true) as
 with need as (
   select i.id as item_id, p.supplier_id, sum(p.quantity * i.per_jean)::int as necesita, count(*)::int as refs
   from supply_items i
   join pipeline_abierto p on not p.insumos_consumidos and not p.vencida and coalesce(p.quantity,0) > 0
     and (i.kind in ('boton','etiqueta','marquilla')
       or (i.kind = 'tache' and (i.only_supplier_id is null or i.only_supplier_id = p.supplier_id))
       or (i.kind = 'garra' and i.id = p.garra_id))
     and not exists (select 1 from supply_moves c where c.kind = 'consumo' and c.item_id = i.id and c.pipeline_id = p.id)
   where i.active group by 1, 2),
 mv as (
   select item_id, supplier_id,
     coalesce(sum(qty) filter (where kind = 'entrega'),0)::int as entregado,
     coalesce(sum(qty) filter (where kind = 'devolucion'),0)::int as devuelto,
     coalesce(sum(qty) filter (where kind = 'consumo'),0)::int as consumido
   from supply_moves where supplier_id is not null group by 1, 2)
 select i.id as item_id, i.kind, i.name, s.id as supplier_id, s.name as supplier_name,
   coalesce(mv.entregado,0) as entregado, coalesce(mv.devuelto,0) as devuelto, coalesce(mv.consumido,0) as consumido,
   (coalesce(mv.entregado,0) - coalesce(mv.devuelto,0) - coalesce(mv.consumido,0)) as tiene,
   coalesce(need.necesita,0) as necesita, coalesce(need.refs,0) as refs,
   greatest(0, coalesce(need.necesita,0) - (coalesce(mv.entregado,0) - coalesce(mv.devuelto,0) - coalesce(mv.consumido,0))) as falta
 from supply_items i cross join suppliers s
 left join mv on mv.item_id = i.id and mv.supplier_id = s.id
 left join need on need.item_id = i.id and need.supplier_id = s.id
 where i.active and (i.kind <> 'tache' or i.only_supplier_id is null or i.only_supplier_id = s.id);
create or replace view public.calendar_week_stats with (security_invoker = true) as
 select c.id as calendar_id, c.week_number, c.start_date, c.end_date, c.status,
   count(p.id)::int as total,
   count(*) filter (where p.status = 'listo' or p.approved)::int as listas,
   count(*) filter (where p.approved)::int as aprobadas,
   count(*) filter (where p.status = 'listo' and not p.approved)::int as por_aprobar,
   count(*) filter (where p.id is not null and p.assignee is null)::int as sin_dueno
 from calendars c left join calendar_pieces p on p.calendar_id = c.id
 group by c.id;

-- ═══ Ciclo de vida ═══
-- Estados permitidos: calendars.status (draft, active, closed, archived) · product_pipeline.status (pendiente, llego, cancelado, vencido)
-- calendar_pieces.status (pendiente, listo) · bodega_moves.kind (recepcion, traslado, devolucion, ajuste)
-- product_pipeline.updated_at y status_changed_at los mantiene el trigger touch_pipeline.
-- lifecycle_tick() corre a diario (cron lifecycle-daily, 06:10 Bogotá):
--   semanas activas terminadas hace más de 7 días → closed (closed_at)
--   referencias pendientes con más de 60 días de atraso → vencido (nota con la fecha prometida; se reabren desde Producción)
--   lotes sin referencias pendientes → closed_at
