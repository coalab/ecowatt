-- 유입 경로 구분: page_view에 source를 저장하고 일별로 집계한다.
alter table public.service_logs
  add column source text check (source in ('class','blog','cafe','youtube','sns'));

create or replace function public.record_service_logs(p_ip_hash text, p_events jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n    integer := jsonb_array_length(p_events);
  used integer;
  r    record;
begin
  delete from public.service_log_rate where window_start < now() - interval '2 days';

  for r in
    select * from (values
      (1, 'ip:'    || p_ip_hash, date_trunc('minute', now()), 600),
      (2, 'ipday:' || p_ip_hash, date_trunc('day',    now()), 5000),
      (3, 'all:minute',          date_trunc('minute', now()), 1200),
      (4, 'all:day',             date_trunc('day',    now()), 20000)
    ) as t(ord, bucket, win, lim)
    order by ord
  loop
    insert into public.service_log_rate as s (bucket, window_start, hits)
    values (r.bucket, r.win, n)
    on conflict (bucket, window_start) do update set hits = s.hits + excluded.hits
    returning s.hits into used;

    if used > r.lim then
      return false;
    end if;
  end loop;

  insert into public.service_logs (event_name, level, page, duration_ms, occurred_at, source)
  select e.event_name, e.level, e.page, e.duration_ms, e.occurred_at, e.source
  from jsonb_to_recordset(p_events)
    as e(event_name text, level text, page text, duration_ms integer, occurred_at timestamptz, source text);

  return true;
end;
$$;

create table public.ecowatt_daily_sources (
  day    date not null,
  source text not null,  -- 'direct' = 구분 값 없이 들어온 방문
  visits int  not null,
  primary key (day, source)
);
alter table public.ecowatt_daily_sources enable row level security;

select cron.schedule('ecowatt-daily-sources', '35 15 * * *', $job$
  insert into public.ecowatt_daily_sources
  select (received_at at time zone 'Asia/Seoul')::date, coalesce(source, 'direct'), count(*)
  from public.service_logs
  where event_name = 'page_view'
    and received_at >= ((now() at time zone 'Asia/Seoul')::date - 3)::timestamp at time zone 'Asia/Seoul'
    and received_at <  (now() at time zone 'Asia/Seoul')::date::timestamp at time zone 'Asia/Seoul'
  group by 1, 2
  on conflict (day, source) do update set visits = excluded.visits;
$job$);
