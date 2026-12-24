# 에코와트 로그 수집: 구조 · 배포 · 검증

## 1. 소스 분석 결과

에코와트는 빌드 없는 단일 `index.html`이며, 서버 통신은 Open-Meteo 기온 조회 하나뿐입니다.

| 영역 | 사용자 행동 | 오류가 날 수 있는 곳 |
|---|---|---|
| 에너지 절감 | 입력 변경, 초기화, 결과 복사 | 클립보드 권한 |
| 탄소발자국 | 배출계수·사용량 변경, 진단값 가져오기 | - |
| 한 달 기록 | 일별 저장, 지우기, 타이머, 칸에 반영 | localStorage 읽기/쓰기 |
| 공통 | 페이지 접속, 탭 이동, 공유 | 기온 API, 예기치 못한 스크립트 오류 |

기존 코드는 localStorage와 API 오류를 `catch`로 삼키고 있어, 그 `catch` 안에 로그를 넣었습니다.

## 2. 기록 항목과 이벤트

`event_name`, `level`, `page`(energy·carbon·log), `duration_ms`(해당할 때만), `occurred_at`(브라우저), `received_at`(서버)

| 이벤트 | 레벨 |
|---|---|
| page_view, tab_view, calc_run, calc_reset, carbon_run, result_copy, share_used | info |
| record_saved, record_reset, timer_toggle, timer_applied, weather_loaded | info |
| result_copy_failed | warn |
| record_load_failed, record_save_failed, weather_api_error, js_error, promise_error | error |

- 처리 시간: page_view(접속~화면 구성), record_saved(저장), weather_loaded/weather_api_error(API)
- 입력값, 오류 메시지, 스택, URL, 위치 좌표, 사용자 ID는 저장하지 않습니다. 그래서 `js_error`만으로는 원인 줄을 알 수 없고, 시각·탭을 단서로 재현해야 합니다.
- 같은 이벤트가 2초 안에 반복되면 한 번만 보냅니다. 타이머 시작 직후 정지하면 1건입니다.

## 3. 파일

| 파일 | 내용 |
|---|---|
| `logger.js` (신규) | `sendLog()`, 전송, 전역 오류 수집 |
| `index.html` (수정) | logger 연결, 복사·저장·타이머·기온 API 지점에 `sendLog` 호출 |
| `supabase/migrations/*_service_logs.sql` | 테이블, RLS, 권한, 빈도 제한 함수 |
| `supabase/functions/collect-log/` | Edge Function (`index.ts`, `validate.ts`) |
| `supabase/config.jsonc` | 함수 설정 |
| `supabase/cleanup.sql` | 선택: 오래된 데이터 자동 삭제 |

사용법: `sendLog('calc_run', { page: 'energy', durationMs: 12 })`
새 이벤트는 `validate.ts`의 `EVENTS`에 추가하고 함수를 다시 배포해야 받아들여집니다.

## 4. 인증 방식과 남용 방지

다른 서비스(게시판, 뉴스)와 **같은 Supabase 프로젝트**를 쓰므로 익명 인증과 CAPTCHA를 켜지 않습니다. 익명 사용자는 `authenticated` 역할을 받아 다른 테이블의 정책에 걸리고, CAPTCHA는 프로젝트의 모든 로그인에 적용되기 때문입니다.

| 방어 | 값 |
|---|---|
| IP당 | 분당 600건, 하루 5,000건 |
| 전체 | 분당 1,200건, 하루 20,000건(UTC 기준) |
| 요청 크기 | 4KB, 1회 10건 |
| 검증 | 이벤트·페이지 허용 목록, 정의 밖 필드 거부, 시각 범위(-24시간~+5분) |
| Origin | 허용 목록. 브라우저 밖에서는 위조할 수 있으므로 보조 수단 |

IP는 원문을 저장하지 않고 날짜를 섞은 HMAC 해시만 카운터에 넣으며, 2일이 지난 값은 다음 요청 때 지웁니다. 가짜 로그를 완전히 막지는 못하므로 통계는 참고용으로 보세요.

## 5. 배포

- 프로젝트: `onfddgmyzkeaxidpdwra` (`coalab's Project`)
- SQL: `supabase/migrations/`의 파일을 SQL Editor에서 한 번 실행합니다. 이 프로젝트에는 다른 저장소의 마이그레이션이 있으므로 `supabase db push`는 쓰지 마세요.
- 함수: `npx supabase functions deploy collect-log --project-ref onfddgmyzkeaxidpdwra --no-verify-jwt --use-api`
- 프런트엔드: `logger.js`의 `url`만 있으면 됩니다. 키는 넣지 않습니다.
- 선택: `supabase/cleanup.sql`로 90일 지난 로그 삭제

## 6. 검증

1. 사이트에서 계산·기록 저장을 하고, 개발자 도구 Network에서 `collect-log`가 **204**인지 확인합니다.
2. SQL Editor:
```sql
select received_at, event_name, level, page, duration_ms
from public.service_logs order by id desc limit 20;
```
3. 테이블 직접 접근 차단 확인 (401 또는 403이어야 정상)
```bash
curl -i "https://onfddgmyzkeaxidpdwra.supabase.co/rest/v1/service_logs?select=*" -H "apikey: <publishable key>"
```
4. 다른 Origin 거부 확인 (403)
```bash
curl -i -X POST https://onfddgmyzkeaxidpdwra.supabase.co/functions/v1/collect-log -H "Origin: https://evil.example"
```
5. 장애 격리: `*supabase.co*`를 Block 해도 계산·저장이 그대로 되는지 확인
6. Security Advisor에서 `service_logs`의 "RLS 정책 없음"(INFO)은 의도한 것입니다.

## 7. 문제 해결

| 증상 | 확인 |
|---|---|
| 요청이 아예 없음 | `logger.js`의 `url` |
| 403 | `ECOWATT_ALLOWED_ORIGINS` (끝의 `/` 없이) |
| 429 | 빈도 제한. 1분 뒤 재시도 |
| 500 | 함수 로그의 오류 코드, 마이그레이션 적용 여부 |

전송 실패한 로그는 버려질 수 있습니다. 감사 기록 용도로는 쓰지 마세요.
