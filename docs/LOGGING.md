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
| `logger.js` (신규) | `sendLog()`, 익명 인증, 전송, 전역 오류 수집 |
| `index.html` (수정) | logger 연결, 복사·저장·타이머·기온 API 지점에 `sendLog` 호출 |
| `supabase/migrations/*_service_logs.sql` | 테이블, RLS, 권한, 빈도 제한 함수 |
| `supabase/functions/collect-log/` | Edge Function (`index.ts`, `validate.ts`) |
| `supabase/config.jsonc` | 함수 설정 |
| `supabase/cleanup.sql` | 선택: 오래된 데이터 자동 삭제 |

사용법: `sendLog('calc_run', { page: 'energy', durationMs: 12 })`
새 이벤트는 `validate.ts`의 `EVENTS`에 추가하고 함수를 다시 배포해야 받아들여집니다.

## 4. 익명 인증 검토와 남용 방지

비회원 서비스라 **Supabase 익명 인증 + Turnstile**을 씁니다.

- **전용 Supabase 프로젝트를 새로 만드세요.** 익명 사용자도 `authenticated` 역할을 받습니다. 다른 서비스의 프로젝트에서 켜면 "로그인 사용자 허용" 정책이 익명 방문자에게도 열립니다.
- 첫 방문 때 익명 사용자 1명이 생기고, 같은 브라우저에서는 세션을 재사용합니다.
- **수업 때 주의:** 익명 가입은 기본 IP당 1시간 30건입니다. 한 강의실이 같은 IP를 쓰면 30명 이후의 로그가 빠집니다(계산기는 정상 동작). 수업 전에 한도를 올리세요.

| 방어 | 값 |
|---|---|
| Turnstile (봇의 익명 가입 차단) | 대시보드 설정 |
| 익명 사용자당 | 분당 60건 |
| 전체 | 분당 1,200건, 하루 50,000건(UTC 기준) |
| 요청 크기 | 4KB, 1회 10건 |
| 검증 | 이벤트·페이지 허용 목록, 정의 밖 필드 거부, 시각 범위(-24시간~+5분) |
| Origin | 허용 목록. 브라우저 밖에서는 위조할 수 있으므로 보조 수단 |

publishable key를 아는 사람은 누구나 익명 로그인을 할 수 있으므로, 가짜 로그를 완전히 막지는 못합니다. 통계는 참고용으로 보세요.

## 5. 배포 (순서대로)

**① 프로젝트 생성**: supabase.com에서 `ecowatt-logs` 새 프로젝트 (리전: Seoul)

**② Turnstile**: Cloudflare 대시보드 → Turnstile → 위젯 추가. 호스트명 `ecowatt.coalab.co.kr`, `coalab.github.io`. Site key와 Secret key를 받습니다.

**③ Supabase 대시보드**
- Authentication → Sign In / Providers → **Allow anonymous sign-ins** 켜기
- Authentication → Attack Protection → CAPTCHA 켜기, Turnstile 선택, **Secret key는 여기에만** 입력
- Authentication → Rate Limits → 익명 가입 한도를 수업 인원 이상으로

**④ SQL과 함수 배포** (저장소 루트에서)

```bash
npx supabase login
npx supabase link --project-ref <프로젝트-ref>
npx supabase db push
npx supabase functions deploy collect-log --use-api
npx supabase secrets set ALLOWED_ORIGINS="https://ecowatt.coalab.co.kr,https://coalab.github.io"
```

SQL Editor에 마이그레이션 파일을 붙여 실행해도 됩니다(둘 중 하나만).
secret key는 Supabase가 함수 환경에 자동으로 넣으므로 따로 설정하거나 복사하지 않습니다.

**⑤ 프런트엔드 켜기**: `logger.js` 상단 세 값을 채우고 push 합니다.

```js
url: 'https://<프로젝트-ref>.supabase.co',
publishableKey: 'sb_publishable_...',   // sb_secret_ 는 절대 금지
turnstileSiteKey: '0x...'               // site key (공개)
```

값이 비어 있으면 아무것도 전송하지 않으므로, ④ 전에 코드를 먼저 올려도 안전합니다.
저장소 루트를 그대로 게시하므로 `supabase/`, `docs/` 파일도 웹에서 열립니다. 비밀값은 넣지 마세요.

**⑥ (선택)** `supabase/cleanup.sql` 실행: 로그 90일, 익명 사용자 30일 후 삭제

## 6. 검증 (배포 후)

1. 사이트를 열고 계산·복사·기록 저장을 해 봅니다. 개발자 도구 Network에서 `collect-log`가 **204**인지 확인합니다.
2. SQL Editor:
```sql
select received_at, event_name, level, page, duration_ms
from public.service_logs order by id desc limit 20;
```
3. 차단 확인. 401 또는 403(권한 오류)이어야 정상입니다.
```bash
curl -i "https://<ref>.supabase.co/rest/v1/service_logs?select=*" -H "apikey: <publishable key>"
curl -i -X DELETE "https://<ref>.supabase.co/rest/v1/service_logs?id=gt.0" -H "apikey: <publishable key>"
```
4. 함수 거부 확인
```bash
F=https://<ref>.supabase.co/functions/v1/collect-log
curl -i -X POST $F -H "Origin: https://evil.example"                   # 403
curl -i -X POST $F -H "Origin: https://ecowatt.coalab.co.kr" -d '{}'   # 401
```
5. API 오류: Network에서 `api.open-meteo.com` 요청을 Block 하고 새로고침 → `weather_api_error`
6. 프로그램 오류: 콘솔에서 `setTimeout(()=>{throw new Error('test')})` → `js_error` (콘솔 실행은 브라우저에 따라 안 잡힐 수 있습니다)
7. 장애 격리: `*supabase.co*`를 Block 해도 계산·저장이 그대로 되는지 확인
8. 대시보드 Security Advisor 확인. 정책 없는 RLS 안내(INFO)는 의도한 것입니다.

## 7. 문제 해결

| 증상 | 확인 |
|---|---|
| 요청이 아예 없음 | `logger.js` 값, Turnstile 호스트명, 익명 로그인 설정 |
| 401 | 다른 프로젝트의 키를 넣었는지 |
| 403 | `ALLOWED_ORIGINS` (끝의 `/` 없이) |
| 429 | 빈도 제한. 1분 뒤 재시도 |
| 500 | 함수 로그의 오류 코드, 마이그레이션 적용 여부 |

전송 실패한 로그는 버려질 수 있습니다. 감사 기록 용도로는 쓰지 마세요.
