-- ═══ Insumos para los talleres · garras (por diseño), botones, taches (solo Createxa), etiqueta, marquilla ═══
-- supply_items   catálogo de insumos (per_jean = cuántos lleva cada jean; only_supplier_id = solo ese taller)
-- supply_moves   compra (entra a LUXUR), entrega (LUXUR → taller), devolucion (taller → LUXUR),
--                consumo (automático cuando la referencia pasa a proceso/lavandería o llega), ajuste (±)
-- product_pipeline.garra_id  qué diseño de garra lleva cada referencia
-- medellin_stock  foto de Shopify Medellín por talla (casa + tienda), la llena bodega-shopify {action:"snapshot"} cada 30 min
create table if not exists public.supply_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('garra','boton','tache','etiqueta','marquilla')),
  name text not null, photo_url text, per_jean int not null default 1,
  only_supplier_id uuid references public.suppliers(id),
  reorder_point int not null default 0, vendor text, vendor_phone text,
  lead_days int not null default 15, min_order int not null default 0, unit_cost numeric,
  active boolean not null default true, created_at timestamptz not null default now());
create table if not exists public.supply_moves (
  id bigserial primary key, item_id uuid not null references public.supply_items(id) on delete cascade,
  kind text not null check (kind in ('compra','entrega','devolucion','consumo','ajuste')),
  qty int not null, supplier_id uuid references public.suppliers(id), pipeline_id uuid,
  note text, created_by text, created_at timestamptz not null default now());
alter table public.supply_items enable row level security; alter table public.supply_moves enable row level security;
create policy supply_items_team on public.supply_items for all to authenticated using (public.is_team_member()) with check (public.is_team_member());
create policy supply_moves_team on public.supply_moves for all to authenticated using (public.is_team_member()) with check (public.is_team_member());
alter table public.product_pipeline add column if not exists garra_id uuid references public.supply_items(id);
create unique index if not exists supply_moves_consumo_once on public.supply_moves(item_id, pipeline_id) where kind = 'consumo';
-- consumo automático: ver funciones supply_consume_on_progress (product_pipeline) y supply_consume_on_batch_progress (production_batches)
create table if not exists public.medellin_stock (
  product_gid text not null, size text not null, available int not null default 0, title text, image text,
  updated_at timestamptz not null default now(), primary key (product_gid, size));
alter table public.medellin_stock enable row level security;
create policy medellin_stock_team on public.medellin_stock for select to authenticated using (public.is_team_member());
-- cron: refresh-medellin-30min → bodega-shopify {action:"snapshot"}
