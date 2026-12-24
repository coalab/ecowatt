// 이벤트 허용 목록. 로그 레벨은 클라이언트가 아니라 여기서 정한다.
export const EVENTS: Record<string, "info" | "warn" | "error"> = {
  page_view: "info",
  tab_view: "info",
  calc_run: "info",
  calc_reset: "info",
  carbon_run: "info",
  result_copy: "info",
  share_used: "info",
  record_saved: "info",
  record_reset: "info",
  timer_toggle: "info",
  timer_applied: "info",
  weather_loaded: "info",
  result_copy_failed: "warn",
  record_load_failed: "error",
  record_save_failed: "error",
  weather_api_error: "error",
  js_error: "error",
  promise_error: "error",
};

const PAGES = ["energy", "carbon", "log"];
// 유입 경로 허용 값. logger.js의 SOURCES와 같아야 한다.
export const SOURCES = ["class", "blog", "cafe", "youtube", "sns"];
const KEYS = ["event", "page", "duration_ms", "occurred_at", "source"];
export const MAX_BATCH = 10;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 통과하면 DB에 넣을 행 배열, 아니면 null (하나라도 틀리면 전체 거부) */
export function validate(body: unknown, now = Date.now()) {
  if (!isObject(body) || Object.keys(body).join() !== "events") return null;
  const list = body.events;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_BATCH) return null;

  const rows = [];
  for (const e of list) {
    if (!isObject(e) || Object.keys(e).some((k) => !KEYS.includes(k))) return null;
    const { event, page, duration_ms = null, occurred_at, source = null } = e;
    if (source !== null && !(typeof source === "string" && SOURCES.includes(source))) return null;
    if (typeof event !== "string" || !Object.hasOwn(EVENTS, event)) return null;
    if (typeof page !== "string" || !PAGES.includes(page)) return null;
    if (duration_ms !== null &&
      !(Number.isInteger(duration_ms) && (duration_ms as number) >= 0 && (duration_ms as number) <= 600000)) return null;
    if (typeof occurred_at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(occurred_at)) return null;
    const t = Date.parse(occurred_at);
    if (!(t >= now - 86400000 && t <= now + 300000)) return null;
    rows.push({ event_name: event, level: EVENTS[event], page, duration_ms, occurred_at: new Date(t).toISOString(), source });
  }
  return rows;
}
