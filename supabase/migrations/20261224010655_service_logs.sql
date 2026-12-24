-- 에코와트 서비스 로그
create table public.service_logs (
  id          bigint generated always as identity primary key,
  event_name  text        not null check (event_name ~ '^[a-z_]{1,40}$'),
  level       text        not null check (level in ('info','warn','error')),
  page        text        not null check (page in ('energy','carbon','log')),
  duration_ms integer     check (duration_ms between 0 and 600000),
  occurred_at timestamptz not null,                -- 브라우저에서 발생한 시간
  received_at timestamptz not null default now()   -- 서버가 받은 시간
);
create index service_logs_received_idx on public.service_logs (received_at desc);
create index service_logs_event_idx on public.service_logs (event_name, received_at desc);

-- 요청 빈도 제한 카운터 (IP 해시만 보관, service_logs와 연결하지 않는다)
create table public.service_log_rate (
  bucket       text        not null,
  window_start timestamptz not null,
  hits         integer     not null,
  primary key (bucket, window_start)
);

-- RLS 활성화 + 정책 없음 = anon/authenticated 조회·입력·수정·삭제 모두 차단
alter table public.service_logs     enable row level security;
alter table public.service_log_rate enable row level security;

revoke all on table public.service_logs, public.service_log_rate from public, anon, authenticated;
grant select, insert, delete         on table public.service_logs     to service_role;
grant select, insert, update, delete on table public.service_log_rate to service_role;

-- 한도 확인과 저장을 한 트랜잭션에서 처리. false = 한도 초과
create function public.record_service_logs(p_ip_hash text, p_events jsonb)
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
      (1, 'ip:'    || p_ip_hash, date_trunc('minute', now()), 600),   -- IP당 1분 (강의실 공용 IP 고려)
      (2, 'ipday:' || p_ip_hash, date_trunc('day',    now()), 5000),  -- IP당 하루(UTC)
      (3, 'all:minute',          date_trunc('minute', now()), 1200),  -- 전체 1분
      (4, 'all:day',             date_trunc('day',    now()), 20000)  -- 전체 하루(UTC)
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

  insert into public.service_logs (event_name, level, page, duration_ms, occurred_at)
  select e.event_name, e.level, e.page, e.duration_ms, e.occurred_at
  from jsonb_to_recordset(p_events)
    as e(event_name text, level text, page text, duration_ms integer, occurred_at timestamptz);

  return true;
end;
$$;

revoke all on function public.record_service_logs(text, jsonb) from public, anon, authenticated;
grant execute on function public.record_service_logs(text, jsonb) to service_role;
