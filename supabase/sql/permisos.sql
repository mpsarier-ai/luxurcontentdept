-- LUXUR Ops · Permisos como datos (diciembre 2026)
-- Una sola fuente de verdad: public.team_members. Quién es cada quien, con qué correos entra
-- y qué puede ver. Antes había listas de correos repartidas en index.html (EMAIL_ALIASES,
-- LAUNCH_OWNERS, PAYMENTS_VIEWERS), calendar.html (EMAIL_ALIASES), coleccion.html (ALLOWED),
-- la función is_collection_viewer() y la tabla allowed_emails. Todas se reemplazaron por esto.
--
-- Aplicado por el MCP de Supabase (sin drop). allowed_emails queda sin uso; se borra cuando
-- haya una ventana con confirmación en pantalla.

alter table public.team_members add column if not exists aliases text[] not null default '{}';
alter table public.team_members add column if not exists perms   text[] not null default '{}';
alter table public.team_members add column if not exists active  boolean not null default true;
comment on column public.team_members.aliases is 'Otros correos con los que la misma persona entra (ej. hotmail). Siempre en minúscula.';
comment on column public.team_members.perms   is 'Permisos como datos: approve, launches, payments, collection, admin.';

-- Semilla (estado real al 2026-12-09)
update public.team_members set aliases = '{isasazar@hotmail.com}' where email = 'isabellasalazara13@gmail.com';
update public.team_members set perms = '{approve,launches,payments,collection,admin}', can_approve = true where email = 'mpsarier@gmail.com';
update public.team_members set perms = '{launches,payments,collection}' where email = 'isabellasalazara13@gmail.com';
-- La cuenta de la tienda entraba por allowed_emails sin ser del equipo: ahora es un viewer
-- (los selectores de responsable ya filtran role = 'viewer').
insert into public.team_members (email, name, role, color, can_approve, perms)
  values ('luxurunitedboutique@gmail.com', 'Tienda LUXUR', 'viewer', '#C9868E', false, '{}')
  on conflict (email) do nothing;

-- Mi fila, resuelta por correo o por alias. La app la pide una vez al entrar (ME).
create or replace function public.team_me()
returns public.team_members
language sql stable security definer set search_path = public as $$
  select t.* from public.team_members t
  where t.active and (t.email = lower(auth.email()) or lower(auth.email()) = any(t.aliases))
  order by (t.email = lower(auth.email())) desc limit 1
$$;

-- ¿Tengo el permiso p? 'approve' también se cumple con can_approve (columna histórica).
create or replace function public.has_perm(p text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.team_members t
    where t.active and (t.email = lower(auth.email()) or lower(auth.email()) = any(t.aliases))
      and (p = any(t.perms) or (p = 'approve' and t.can_approve))
  )
$$;

-- Lo que usan todas las políticas RLS. Antes leía allowed_emails.
create or replace function public.is_team_member()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.team_members t
    where t.active and (t.email = lower(auth.email()) or lower(auth.email()) = any(t.aliases))
  )
$$;

-- Antes tenía tres correos quemados.
create or replace function public.is_collection_viewer()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_perm('collection')
$$;

revoke execute on function public.team_me() from public, anon;
revoke execute on function public.has_perm(text) from public, anon;
grant execute on function public.team_me() to authenticated, service_role;
grant execute on function public.has_perm(text) to authenticated, service_role;

-- Cómo se usa
-- · Dar acceso a alguien nuevo: insert en team_members (email, name, role, color). Listo: RLS la deja entrar.
-- · Quitar acceso: update team_members set active = false. No borrar: las piezas y movimientos la referencian.
-- · Entra con otro correo: update team_members set aliases = aliases || '{otro@correo.com}'.
-- · Ver pagos / colección / tareas de lanzamiento: update team_members set perms = perms || '{payments}'.
-- · Aprobar piezas: can_approve = true (o 'approve' en perms).
-- En el front: ME (mi fila), TEAM (equipo activo), canonicalEmail(e), hasPerm(p). Nada más.
