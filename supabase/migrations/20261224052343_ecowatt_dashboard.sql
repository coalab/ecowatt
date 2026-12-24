-- 관리자 대시보드용 집계 (최근 30일, KST). ecowatt-stats 함수만 호출한다.
create function public.ecowatt_dashboard()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with l as (
    select *, (received_at at time zone 'Asia/Seoul')::date as day
    from public.service_logs
    where received_at >= ((now() at time zone 'Asia/Seoul')::date - 29)::timestamp at time zone 'Asia/Seoul'
  )
  select jsonb_build_object(
    'daily', coalesce((select jsonb_agg(d order by d.day desc) from (
      select day,
        count(*) filter (where event_name = 'page_view') as visits,
        count(*) filter (where event_name = 'calc_run') as calcs,
        count(*) filter (where event_name in ('result_copy','share_used')) as shares,
        count(*) filter (where level = 'error') as errors
      from l group by day) d), '[]'),
    'sources', coalesce((select jsonb_agg(s order by s.visits desc) from (
      select coalesce(to_jsonb(l)->>'source', 'direct') as source, count(*) as visits
      from l where event_name = 'page_view' group by 1) s), '[]'),
    'recent', coalesce((select jsonb_agg(r) from (
      select received_at, event_name, level, page from l order by id desc limit 30) r), '[]')
  );
$$;

revoke all on function public.ecowatt_dashboard() from public, anon, authenticated;
grant execute on function public.ecowatt_dashboard() to service_role;
