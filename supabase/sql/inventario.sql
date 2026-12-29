-- LUXUR Ops · Inventario de tienda y bodega (diciembre 2026)
-- Reemplaza el modelo "casa = libro, tienda = Shopify Medellín − casa" por el modelo con el que
-- Isa ya operaba en su app: TIENDA y BODEGA son cada una un libro propio (base + movimientos).
-- Shopify Medellín (medellin_stock) queda solo para comparar ("vs Shopify") y para sugerir qué
-- subir. Migrado desde la app de Isa el 2026-12-09 (scripts/importar_isa.py).
-- Aplicado por el MCP de Supabase, sin drop.

-- ─── Catálogo del inventario ───────────────────────────────────────────────
-- id = slug estable (el mismo que usaba Isa). product_gid se casa por nombre con Shopify.
create table if not exists public.inv_products (
  id          text primary key,
  nombre      text not null,
  seccion     text not null default 'TOPS' check (seccion in ('JEANS','TOPS','TANK TOPS','MAI PETIT')),
  orden       int  not null default 999,
  tallas      text[] not null default '{}',
  archivado   boolean not null default false,
  product_gid text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists inv_products_gid on public.inv_products(product_gid);

-- ─── Libro: un movimiento (cabecera) con líneas por ubicación ─────────────
-- tipo: base (conteo inicial) · ingreso · salida (pedidos web/manuales, daños) · venta (POS de la
-- noche) · traslado (bodega → tienda: línea −c en bodega y +c en tienda) · ajuste (cambios, conteos).
-- Nada se borra: "Deshacer" marca anulado_at y las vistas lo ignoran.
create table if not exists public.inv_moves (
  id          text primary key default gen_random_uuid()::text,
  tipo        text not null check (tipo in ('base','ingreso','salida','venta','traslado','ajuste')),
  ubic        text check (ubic in ('tienda','bodega')),
  cambio      boolean not null default false,
  fecha       date not null default (now() at time zone 'America/Bogota')::date,
  ref         text,
  nota        text,
  pedidos     text[] not null default '{}',
  source      text not null default 'app',   -- app · isa · hoja · pos · asistente · subir · revisar · bodega3d
  created_by  text,
  created_at  timestamptz not null default now(),
  anulado_at  timestamptz,
  anulado_by  text
);
-- Huella del movimiento importado (md5 del JSON): si no cambió, la reimportación lo salta.
alter table public.inv_moves add column if not exists ext_hash text;
create index if not exists inv_moves_created on public.inv_moves(created_at desc);
create index if not exists inv_moves_pedidos on public.inv_moves using gin(pedidos);

create table if not exists public.inv_lines (
  id          bigserial primary key,
  move_id     text not null references public.inv_moves(id) on delete cascade,
  product_id  text not null references public.inv_products(id),
  size        text not null,
  qty         int  not null check (qty <> 0),
  loc         text not null check (loc in ('tienda','bodega'))
);
-- Al editar un movimiento sus líneas viejas no se borran: se marcan replaced_at y se insertan las nuevas.
alter table public.inv_lines add column if not exists replaced_at timestamptz;
create index if not exists inv_lines_move on public.inv_lines(move_id);
create index if not exists inv_lines_prod on public.inv_lines(product_id, size, loc);

-- ─── Pedidos de Shopify (copia de 3 días, la refresca inv-shopify) ─────────
create table if not exists public.shop_orders (
  numero          text primary key,
  cliente         text,
  fecha           timestamptz,
  origen          text,
  es_pos_medellin boolean not null default false,
  pos_otra        boolean not null default false,
  cancelado       boolean not null default false,
  estado_envio    text,
  total           numeric,
  pasarela        text,
  efectivo        numeric not null default 0,
  lineas          jsonb not null default '[]',   -- [{titulo, talla, cantidad_original, cantidad_actual}]
  cambios         jsonb not null default '[]',   -- [{nombre, estado, devolvio[], se_llevo[]}]
  actualizado     timestamptz not null default now()
);
create index if not exists shop_orders_fecha on public.shop_orders(fecha desc);

-- "Por revisar": pedidos que se marcaron como "no sale de aquí" (o ajustados a mano)
create table if not exists public.inv_revision (
  numero text primary key, estado text not null, fecha timestamptz not null default now(), created_by text
);
-- "Subir a tienda": tallas que no se van a subir
create table if not exists public.inv_nosubir (
  product_id text not null references public.inv_products(id), size text not null,
  created_at timestamptz not null default now(), created_by text, primary key (product_id, size)
);

-- ─── Plata de la tienda ────────────────────────────────────────────────────
create table if not exists public.caja_moves (
  id text primary key default gen_random_uuid()::text,
  tipo text not null check (tipo in ('entrada','salida')),
  monto int not null check (monto > 0),
  concepto text not null,
  fecha date not null default (now() at time zone 'America/Bogota')::date,
  quien text, created_by text, created_at timestamptz not null default now()
);
create table if not exists public.pagos (
  numero text primary key, metodo text not null check (metodo in ('efectivo','transferencia')),
  cuenta text, fecha date, total numeric, updated_at timestamptz not null default now(), updated_by text
);
create table if not exists public.saldos (
  id text primary key default gen_random_uuid()::text,
  tipo text not null check (tipo in ('favor','cobrar','cambio')),
  pedido text, nombre text not null, valor int not null default 0, detalle text,
  estado text not null default 'pendiente' check (estado in ('pendiente','resuelto')),
  resuelto_at timestamptz, created_by text, created_at timestamptz not null default now()
);
create table if not exists public.tienda_pendientes (
  id text primary key default gen_random_uuid()::text,
  titulo text not null, detalle text, para text, limite date,
  estado text not null default 'pendiente' check (estado in ('pendiente','proceso','cumplido','no')),
  historial jsonb not null default '[]',   -- [{quien, estado, texto, fecha}]
  created_by text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- Ajustes: caja_inicio (desde cuándo suma la caja), revisar_desde, cuentas, hoja
create table if not exists public.inv_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
-- Filas de la hoja de tienda ya pasadas al inventario
create table if not exists public.hoja_filas (key text primary key, processed_at timestamptz not null default now(), move_id text);

-- ─── RLS ───────────────────────────────────────────────────────────────────
-- Inventario, pedidos, saldos y pendientes: todo el equipo (is_team_member).
-- Caja de efectivo y transferencias: solo quien tiene el permiso 'caja' (team_members.perms).
do $$ declare t text; begin
  foreach t in array array['inv_products','inv_moves','inv_lines','shop_orders','inv_revision','inv_nosubir','saldos','tienda_pendientes','inv_settings','hoja_filas','caja_moves','pagos'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array array['inv_products','inv_moves','inv_lines','shop_orders','inv_revision','inv_nosubir','saldos','tienda_pendientes','inv_settings','hoja_filas'] loop
    if not exists (select 1 from pg_policies where tablename=t and policyname=t||'_team') then
      execute format('create policy %I on public.%I for all to authenticated using ((select public.is_team_member())) with check ((select public.is_team_member()))', t||'_team', t);
    end if;
  end loop;
  foreach t in array array['caja_moves','pagos'] loop
    if not exists (select 1 from pg_policies where tablename=t and policyname=t||'_caja') then
      execute format('create policy %I on public.%I for all to authenticated using ((select public.has_perm(''caja''))) with check ((select public.has_perm(''caja'')))', t||'_caja', t);
    end if;
  end loop;
end $$;
update public.team_members set perms = array(select distinct unnest(perms || '{caja}'))
  where email in ('mpsarier@gmail.com','isabellasalazara13@gmail.com');

-- ─── Ayudantes ─────────────────────────────────────────────────────────────
-- Casar nombres con Shopify sin tildes ni signos; tallas de Shopify al formato del inventario.
create or replace function public.inv_norm(s text) returns text language sql immutable set search_path = public as $$
  select trim(regexp_replace(upper(translate(coalesce(s,''),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN')), '[^A-Z0-9]+', ' ', 'g'))
$$;
create or replace function public.inv_talla(s text) returns text language sql immutable set search_path = public as $$
  select case when s ~* '^(default title|talla [úu]nica|[úu]nica)$' then 'Única' else trim(s) end
$$;

-- ─── Vistas: la verdad del inventario ──────────────────────────────────────
create or replace view public.inv_stock with (security_invoker = true) as
  select l.product_id, l.size, l.loc, sum(l.qty)::int as qty, max(m.created_at) as ultimo
  from public.inv_lines l join public.inv_moves m on m.id = l.move_id
  where m.anulado_at is null and l.replaced_at is null
  group by l.product_id, l.size, l.loc;

-- Una fila por producto × talla: tienda, bodega, Shopify Medellín y la diferencia (físico − Shopify)
create or replace view public.inv_por_talla with (security_invoker = true) as
  with tallas as (select p.id, unnest(p.tallas) as size from public.inv_products p),
  ms as (select product_gid, public.inv_talla(size) as size, sum(available)::int as available, max(image) as image, max(updated_at) as foto
         from public.medellin_stock group by 1, 2)
  select p.id as product_id, p.nombre, p.seccion, p.orden, p.archivado, p.product_gid, t.size,
    array_position(array['XXS','XS','S','M','L','XL','XXL','Única'], t.size) as talla_orden,
    coalesce(st.qty, 0) as tienda, coalesce(sb.qty, 0) as bodega,
    ms.available as shopify,
    case when ms.available is null then null else coalesce(st.qty,0) + coalesce(sb.qty,0) - ms.available end as diferencia,
    ms.image, ms.foto as foto_shopify,
    exists (select 1 from public.inv_nosubir n where n.product_id = p.id and n.size = t.size) as no_subir
  from public.inv_products p
  join tallas t on t.id = p.id
  left join public.inv_stock st on st.product_id = p.id and st.size = t.size and st.loc = 'tienda'
  left join public.inv_stock sb on sb.product_id = p.id and sb.size = t.size and sb.loc = 'bodega'
  left join ms on ms.product_gid = p.product_gid and ms.size = t.size;

-- Ajustes iniciales
insert into public.inv_settings(key, value) values
 ('cuentas', '["Daviplata","Bancolombia Luxur","Nequi MP","Nequi Juan"]'),
 ('hoja_id', '"<id de la hoja de tienda en Drive; el valor real vive solo en la base>"')
on conflict (key) do nothing;
-- caja_inicio y revisar_desde llegan con la migración (scripts/importar_isa.py)

-- ─── Migración desde la app de Isa ─────────────────────────────────────────
-- El paquete llega cifrado (gpg) en trozos por el MCP; nunca pasa por el repo, que es público.
-- RLS activo y sin políticas: solo service role lo lee. Después de importar, body se vacía.
create table if not exists public.inv_import_chunks (
  lote text, seq int, body text, created_at timestamptz default now()
);
alter table public.inv_import_chunks enable row level security;

-- inv_import_isa(p): formato completo (productos[], movimientos[] con hash, caja, pagos, revision,
-- nosubir, pendientes, saldos, ajustes). Idempotente y sin borrar nada:
--   · productos: upsert; movimientos: nuevo → insert; hash distinto → update + líneas viejas
--     replaced_at + líneas nuevas; igual → se salta; los de source 'isa' que ya no vienen → anulado_at.
--   · caja (do nothing), pagos/revision/pendientes/saldos (upsert), nosubir (do nothing), ajustes → inv_settings.
--   · al final casa product_gid por inv_norm(nombre) contra medellin_stock.
-- La definición completa está aplicada en la base; se consulta con
--   select pg_get_functiondef('public.inv_import_isa(jsonb)'::regprocedure);
--
-- inv_import_isa_compacto(c): formato compacto de scripts/importar_isa.py. Expande productos por
-- índice (orden de Isa puede ser fraccionario: se vuelve 10, 20, 30… respetando el orden), convierte
-- el saldo al corte en dos movimientos tipo 'base' (isa-saldo-tienda / isa-saldo-bodega, fecha del
-- corte), calcula el hash de cada movimiento y llama a inv_import_isa.
-- Ambas: security definer, sin execute para public, anon ni authenticated.
revoke execute on function public.inv_import_isa(jsonb) from public, anon, authenticated;
revoke execute on function public.inv_import_isa_compacto(jsonb) from public, anon, authenticated;
--
-- Resultado de la migración (2026-12-09): 154 productos (121 casados con Shopify; 5 activos que
-- Isa creó a mano no existen en Shopify), 2 saldos al corte + 119 movimientos posteriores,
-- tienda 533 y bodega 952 unidades, 333 tallas con stock — 0 diferencias contra la app de Isa.
-- Caja 20, transferencias 37, revisión 83, no subir 63, pendientes 9, saldos 0.

-- ─── Lo que queda del modelo anterior ──────────────────────────────────────
-- bodega_moves, bodega_transfers, bodega_stock y bodega_casa_tienda quedan sin uso (bodega_moves
-- estaba vacío al migrar). Se borran cuando haya ventana con confirmación.

-- ─── Sincronización con Shopify (edge function inv-shopify) ───────────────
-- Todas security definer y sin execute para public, anon ni authenticated: solo las llama la función.
-- inv_upsert_shop_orders(p jsonb) → upsert de pedidos normalizados (mismo formato que la app de Isa).
-- inv_pos_dia(d date) → arma venta-pos-YYYY-MM-DD desde shop_orders (POS Medellín, no cancelados,
--   cantidad_actual > 0, casado por inv_norm(nombre) y talla). Hash de líneas + pedidos: si no cambió
--   no toca nada; si cambió, líneas viejas replaced_at y nuevas. Día sin ventas → anulado_at.
--   Lo que no casa con el inventario queda en la nota como "No rastreado".
-- inv_sync_catalogo(p jsonb) → con la lista viva de Shopify (≥ 50 productos o no hace nada): casa
--   product_gid, reactiva lo que volvió y archiva lo que ya no está, nunca algo con unidades.
-- Definiciones completas: select pg_get_functiondef('public.inv_pos_dia(date)'::regprocedure); etc.
revoke execute on function public.inv_upsert_shop_orders(jsonb) from public, anon, authenticated;
revoke execute on function public.inv_pos_dia(date) from public, anon, authenticated;
revoke execute on function public.inv_sync_catalogo(jsonb) from public, anon, authenticated;

-- Crons (aparecen en sync_health)
select cron.schedule('inv-shopify-15min', '3,18,33,48 * * * *',
  $$select public.sync_call('inv-shopify-15min', 'https://nrpgtlcdvtesjbxpkxha.supabase.co/functions/v1/inv-shopify', '{"action":"sync"}'::jsonb, 120000);$$);
select cron.schedule('inv-catalogo-daily', '20 10 * * *',
  $$select public.sync_call('inv-catalogo-daily', 'https://nrpgtlcdvtesjbxpkxha.supabase.co/functions/v1/inv-shopify', '{"action":"catalogo"}'::jsonb, 120000);$$);
insert into sync_expectations(job, label, every_minutes, source_table, ts_column) values
 ('inv-shopify-15min', 'Pedidos y ventas POS (inventario)', 15, 'shop_orders', 'actualizado'),
 ('inv-catalogo-daily', 'Catálogo del inventario', 1440, null, null)
on conflict (job) do nothing;
-- Backfill hecho el 2026-12-09: {"action":"sync","desde":"2026-11-20"} en dos tandas → 710 pedidos.
-- Las ventas POS ya no dependen de la tarea nocturna de Isa: se rehacen hoy y ayer cada 15 min.

-- ─── Entradas de inventario desde el historial de Shopify (dic 2026) ──────
-- inv-shopify {action:"restocks"} lee FROM inventory SHOW ending_inventory_units GROUP BY product_title
-- TIMESERIES day y guarda cada salto hacia arriba (+5 uds y ≥10 % de lo que había). Analytics · Jeans
-- toma la entrada cercana a la publicación como lanzamiento y las siguientes como restocks.
-- Backfill del 2026-12-10: 365 días → 299 entradas. El catálogo diario (5:20 am) repasa 10 días.
create table if not exists public.inv_restock_eventos (
  product_title text not null,
  day date not null,
  unidades int not null,
  antes int,
  despues int,
  detectado_at timestamptz not null default now(),
  primary key (product_title, day)
);
alter table public.inv_restock_eventos enable row level security;
create policy inv_restock_eventos_team on public.inv_restock_eventos for select to authenticated using (public.is_team_member());
-- inv_upsert_restocks(p jsonb): upsert por (product_title, day). Solo service role.
revoke execute on function public.inv_upsert_restocks(jsonb) from public, anon, authenticated;


-- ═══ Aviso de "hay que subir" (aplicado 29 dic 2026) ═══
-- Lo usa la edge function inv-subir-alertas (cada 15 min): tallas ya avisadas, para avisar una sola vez.
-- La fila se borra cuando la talla vuelve a tener unidades en tienda. Solo rol de servicio.
create table if not exists public.inv_subir_avisos (
  product_id text not null,
  size text not null,
  avisado_at timestamptz not null default now(),
  primary key (product_id, size)
);
alter table public.inv_subir_avisos enable row level security;
revoke all on public.inv_subir_avisos from public, anon, authenticated;
grant all on public.inv_subir_avisos to service_role;
-- A quién le llega: team_members con 'subir' en perms (dar el aviso = agregar el permiso).
select cron.schedule('inv-subir-alertas-15min', '5,20,35,50 * * * *',
  $$select public.sync_call('inv-subir-alertas-15min', 'https://nrpgtlcdvtesjbxpkxha.supabase.co/functions/v1/inv-subir-alertas', '{}'::jsonb, 60000);$$);
insert into public.sync_expectations (job, label, every_minutes) values ('inv-subir-alertas-15min', 'Avisos de subir a tienda', 15)
  on conflict (job) do nothing;
