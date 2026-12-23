-- 선택: 오래된 데이터 자동 삭제. SQL Editor에서 한 번 실행한다.
-- 익명 사용자 삭제 때문에 에코와트 전용 프로젝트에서만 실행할 것.
create extension if not exists pg_cron;

select cron.schedule('ecowatt-logs-90d', '17 18 * * *',
  $$delete from public.service_logs where received_at < now() - interval '90 days'$$);

select cron.schedule('ecowatt-rate-2d', '27 18 * * *',
  $$delete from public.service_log_rate where window_start < now() - interval '2 days'$$);

select cron.schedule('ecowatt-anon-30d', '37 18 * * *',
  $$delete from auth.users where is_anonymous is true and created_at < now() - interval '30 days'$$);
