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

`event_name`, `level`, `page`(energy·carbon·log), `duration_ms`(해당할 때만), `occurred_at`(브라우저), `received_at`(서버), `source`(page_view의 유입 경로: `?from=class|blog|cafe|youtube|sns`)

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

## 4. 로그인 없는 수집과 남용 방지

비회원 서비스이고 다른 서비스와 Supabase 프로젝트(`coalab's Project`)를 함께 쓰므로, **익명 인증을 쓰지 않습니다.** 익명 인증을 켜면 익명 방문자가 `authenticated` 역할을 받아 다른 서비스의 정책에 영향을 줄 수 있습니다.

| 방어 | 값 |
|---|---|
| IP당 | 분당 600건, 하루 5,000건 (원문 IP 대신 날짜별 해시, 2일 지난 것은 삭제) |
| 전체 | 분당 1,200건, 하루 20,000건(UTC 기준) |
| 요청 크기 | 4KB, 1회 10건 |
| 검증 | 이벤트·페이지 허용 목록, 정의 밖 필드 거부, 시각 범위(-24시간~+5분) |
| Origin | 허용 목록. 브라우저 밖에서는 위조할 수 있으므로 보조 수단 |

누구나 가짜 로그를 보낼 수 있으니 통계는 참고용으로만 보세요.

## 5. 배포

DB와 함수는 이미 배포되어 있습니다. 함수를 고쳤을 때만 다시 배포합니다.

```bash
npx supabase login
npx supabase functions deploy collect-log --project-ref onfddgmyzkeaxidpdwra --use-api
```

- **`supabase db push`는 쓰지 마세요.** 다른 서비스의 마이그레이션이 같은 프로젝트에 있습니다. DB를 바꿀 때는 SQL Editor에서 필요한 문장만 실행합니다.
- 허용 주소를 늘릴 때만 secret `ECOWATT_ALLOWED_ORIGINS`를 설정합니다. 기본값은 `https://ecowatt.coalab.co.kr`입니다.
- secret key는 Supabase가 함수 환경에 자동으로 넣습니다.
- 프런트엔드는 `index.html`의 `ECOWATT_LOG_CONFIG.url`로 켭니다. 지우면 수집이 꺼집니다. `main`에 push하면 GitHub Pages에 배포됩니다.
- 저장소 루트를 그대로 게시하므로 `supabase/`, `docs/` 파일도 웹에서 열립니다. 비밀값은 넣지 마세요.
- (선택) `supabase/cleanup.sql`: 로그를 90일 뒤 삭제

## 6. 검증

1. 사이트를 열고 계산·탭 이동을 해 봅니다. 개발자 도구 Network에서 `collect-log`가 **204**인지 확인합니다.
2. SQL Editor:
```sql
select received_at, event_name, level, page, duration_ms
from public.service_logs order by id desc limit 20;
```
3. 함수 거부 확인
```bash
F=https://onfddgmyzkeaxidpdwra.supabase.co/functions/v1/collect-log
curl -i -X POST $F -H "Origin: https://evil.example"                   # 403
curl -i -X POST $F -H "Origin: https://ecowatt.coalab.co.kr" -d '{}'   # 400
```

## 7. 문제 해결

| 증상 | 확인 |
|---|---|
| 요청이 아예 없음 | `index.html`의 `url` 값 |
| 403 | `ECOWATT_ALLOWED_ORIGINS` (끝의 `/` 없이) |
| 400 | 새 이벤트를 `validate.ts`에 추가했는지 |
| 429 | 빈도 제한. 1분 뒤 재시도 |
| 500 | 함수 로그의 오류 코드 |

전송 실패는 429·500·네트워크 오류일 때만 다시 시도합니다. 감사 기록 용도로는 쓰지 마세요.
