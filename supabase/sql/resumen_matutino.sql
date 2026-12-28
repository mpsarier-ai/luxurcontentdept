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
