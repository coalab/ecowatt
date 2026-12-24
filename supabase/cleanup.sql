-- 선택: 90일 지난 로그 자동 삭제. SQL Editor에서 한 번 실행한다.
-- IP 해시 카운터는 record_service_logs 함수가 2일 뒤 지운다.
create extension if not exists pg_cron;

select cron.schedule('ecowatt-logs-90d', '17 18 * * *',
  $$delete from public.service_logs where received_at < now() - interval '90 days'$$);
