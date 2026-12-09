-- ═══ Observabilidad de los jobs ═══
-- sync_runs          una fila por llamada a una edge function desde cron: request_id de pg_net, status real, ok, detalle
-- sync_expectations  qué job existe, cada cuánto corre y qué tabla/columna refresca (para medir frescura)
-- sync_call(job,url,body,timeout)  lo usan los cron jobs en vez de net.http_post directo: hace la llamada y la registra
-- sync_collect()     cada 5 min: cruza sync_runs con net._http_response y guarda status/ok/detalle; marca perdidas a los 20 min
-- sync_health        vista: por job, última corrida, último éxito, fallas 24h, frescura de los datos y bandera stale
--                    (stale = datos o último éxito más viejos que 2× el intervalo + 10 min)
-- La app (Inicio) muestra una pastilla cuando algo está stale y una hoja con todas las fuentes.
create table if not exists public.sync_runs (
  id bigserial primary key, job text not null, request_id bigint,
  started_at timestamptz not null default now(), finished_at timestamptz,
  status_code int, ok boolean, detail text, collected boolean not null default false);
create table if not exists public.sync_expectations (
  job text primary key, every_minutes int not null, source_table text, ts_column text, label text);
-- funciones: sync_call, sync_collect, table_max_ts; vista: sync_health (ver dashboard de Supabase o este repo en la fecha del commit)
-- cron: sync-collect-5min (*/5), y todos los refresh-* / digest / alerts llaman sync_call(...)
