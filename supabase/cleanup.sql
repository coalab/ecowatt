-- 선택: 90일이 지난 로그 자동 삭제. SQL Editor에서 한 번 실행한다. (아직 적용하지 않음)
-- 다른 서비스와 함께 쓰는 프로젝트이므로 에코와트 테이블만 지운다.
-- 요청 제한 카운터(service_log_rate)는 저장 함수가 스스로 정리한다.
create extension if not exists pg_cron;

select cron.schedule('ecowatt-logs-90d', '17 18 * * *',
  $$delete from public.service_logs where received_at < now() - interval '90 days'$$);
