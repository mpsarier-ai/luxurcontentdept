-- ═══ Resumen matutino de MP (aplicado dic 2026) ═══
-- Una fila por día con la lectura que escribe la tarea programada de Claude antes de las 5 am:
--   lectura = { titular, decisiones:[{titulo,porque,ir}] (3), agenda:[{hora,titulo,nota}],
--               atencion:[{cuando,titulo,detalle}], resuelto:[{titulo,detalle}] }
-- Las cifras NO se guardan aquí: assets/matutino.js las calcula en vivo con los permisos de quien mira.
-- `datos` y `datos_at` quedaron de la primera versión y no se usan.
--
-- Trae agenda y correo personales. Solo lee quien tenga el permiso 'resumen' en team_members.perms;
-- nadie escribe desde la app (la tarea escribe con el rol de servicio).
-- Este repo es público: aquí va el esquema, nunca el contenido de un resumen.

create table if not exists public.resumen_matutino (
  dia date primary key,
  datos jsonb,
  datos_at timestamptz,
  lectura jsonb,
  lectura_at timestamptz
);
alter table public.resumen_matutino enable row level security;
revoke all on public.resumen_matutino from public, anon, authenticated;
grant select on public.resumen_matutino to authenticated;
grant all on public.resumen_matutino to service_role;
create policy resumen_matutino_perm on public.resumen_matutino
  for select to authenticated using ((select public.has_perm('resumen')));


-- ═══ Resumen por persona (aplicado 29 dic 2026) ═══
-- Una fila por día y por correo: cada persona con el permiso 'resumen' tiene su lectura, escrita por la
-- tarea "Resumen matutino" de su propio Claude (rol de servicio). Cada quien lee solo la suya.
create table if not exists public.resumen_personal (
  dia date not null,
  email text not null,          -- correo canónico de team_members
  lectura jsonb,
  lectura_at timestamptz,
  primary key (dia, email)
);
-- Correo canónico de quien consulta, solo si tiene el permiso 'resumen'
create or replace function public.resumen_dueno()
returns text
language sql stable security definer set search_path = public as $$
  select t.email from public.team_members t
  where t.active and (t.email = lower(auth.email()) or lower(auth.email()) = any(t.aliases))
    and 'resumen' = any(t.perms)
  limit 1
$$;
revoke all on function public.resumen_dueno() from public, anon;
grant execute on function public.resumen_dueno() to authenticated, service_role;
alter table public.resumen_personal enable row level security;
revoke all on public.resumen_personal from public, anon, authenticated;
grant select on public.resumen_personal to authenticated;
grant all on public.resumen_personal to service_role;
create policy resumen_personal_dueno on public.resumen_personal
  for select to authenticated using (email = (select public.resumen_dueno()));
-- Las lecturas que ya existían se copiaron a resumen_personal a nombre de la lead. La tabla vieja queda
-- sin lectores: con el permiso 'resumen' ya en más de una persona, dejarla abierta mostraría el correo
-- de una a la otra.
alter policy resumen_matutino_perm on public.resumen_matutino using (false);

-- Cómo guarda la tarea de cada persona (el correo es el suyo en team_members):
--   insert into public.resumen_personal (dia, email, lectura, lectura_at)
--   values ((now() at time zone 'America/Bogota')::date, '<correo>', $lectura$ … $lectura$::jsonb, now())
--   on conflict (dia, email) do update set lectura = excluded.lectura, lectura_at = excluded.lectura_at;

-- La tarea de la lead sigue guardando en resumen_matutino (no se tocó su instrucción): este disparador
-- copia cada lectura a su fila de resumen_personal, que es lo único que lee la app.
create or replace function public.resumen_matutino_espejo()
returns trigger language plpgsql security definer set search_path = public as $$
declare dueno text;
begin
  select t.email into dueno from public.team_members t
   where t.active and t.role = 'lead' and 'resumen' = any(t.perms) order by t.email limit 1;
  if dueno is not null and new.lectura is not null then
    insert into public.resumen_personal (dia, email, lectura, lectura_at)
    values (new.dia, dueno, new.lectura, coalesce(new.lectura_at, now()))
    on conflict (dia, email) do update set lectura = excluded.lectura, lectura_at = excluded.lectura_at;
  end if;
  return new;
end $$;
revoke all on function public.resumen_matutino_espejo() from public, anon, authenticated;
create or replace trigger resumen_matutino_espejo after insert or update of lectura, lectura_at
  on public.resumen_matutino for each row execute function public.resumen_matutino_espejo();
