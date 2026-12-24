/* 에코와트 로그 수집. 실패해도 서비스 기능에는 영향을 주지 않는다. */
(function () {
  'use strict';
  /* url만 있으면 된다. 비어 있으면 로그 수집 꺼짐. secret / service_role 키는 절대 넣지 않는다. */
  var cfg = Object.assign({ url: '' }, window.ECOWATT_LOG_CONFIG || {});

  window.sendLog = function () {};
  if (!cfg.url) return;

  /* 유입 경로(?from=). 정해 둔 값만 기록하고, 공유 링크에 딸려 가지 않게 주소에서 지운다. */
  var SOURCES = ['class', 'blog', 'cafe', 'youtube', 'sns'], source = null;
  try {
    var u = new URL(location.href), from = u.searchParams.get('from');
    if (from !== null) {
      if (SOURCES.indexOf(from) !== -1) source = from;
      u.searchParams.delete('from');
      history.replaceState(history.state, '', u.href);
    }
  } catch (e) { /* 주소 처리 실패는 무시 */ }

  var queue = [], timer = null, pausedUntil = 0, sending = false, total = 0, errors = 0, last = {};

  function currentPage() {
    var t = document.querySelector('.tab[aria-selected="true"]');
    return t ? t.id.replace('tab-', '') : 'energy';
  }

  /** sendLog(이벤트명, { durationMs, page }) — 문자열 내용이나 입력값은 받지 않는다 */
  window.sendLog = function (event, opts) {
    try {
      opts = opts || {};
      var now = Date.now(), page = opts.page || currentPage(), key = event + '|' + page;
      if (total >= 200 || now - (last[key] || 0) < 2000) return;
      if (/_error$/.test(event) && ++errors > 10) return;
      last[key] = now; total++;
      var row = { event: String(event), page: page, occurred_at: new Date(now).toISOString() };
      if (typeof opts.durationMs === 'number' && isFinite(opts.durationMs))
        row.duration_ms = Math.min(600000, Math.max(0, Math.round(opts.durationMs)));
      if (event === 'page_view' && source) row.source = source;
      queue.push(row);
      if (queue.length > 30) queue.shift();
      schedule(1500);
    } catch (e) { /* 로그 때문에 기능이 멈추면 안 된다 */ }
  };

  function schedule(ms) {
    if (!timer) timer = setTimeout(function () { timer = null; flush(); }, ms);
  }

  function post(batch) {
    var ctl = window.AbortController ? new AbortController() : null;
    if (ctl) setTimeout(function () { ctl.abort(); }, 5000);
    return fetch(cfg.url + '/functions/v1/collect-log', {
      method: 'POST', keepalive: true, signal: ctl ? ctl.signal : undefined,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: batch })
    });
  }

  async function flush() {
    if (sending || !queue.length) return;
    if (Date.now() < pausedUntil) return schedule(pausedUntil - Date.now());
    sending = true;
    var batch = queue.splice(0, 10);
    function requeue(ms) {
      queue = batch.concat(queue).slice(-30);
      pausedUntil = Date.now() + ms;
    }
    try {
      var res = await post(batch);
      if (res.status === 429 || res.status >= 500) requeue(60000);
    } catch (e) {
      requeue(300000); // 네트워크 실패: 5분 쉼
    }
    sending = false;
    if (queue.length) schedule(1500);
  }

  /* 화면을 떠날 때 남은 로그 전송 */
  window.addEventListener('pagehide', function () {
    if (queue.length && Date.now() >= pausedUntil) post(queue.splice(0, 10)).catch(function () {});
  });

  /* 프로그램 오류: 메시지·스택은 입력값이나 URL이 섞일 수 있어 보내지 않는다 */
  window.addEventListener('error', function () { window.sendLog('js_error'); });
  window.addEventListener('unhandledrejection', function () { window.sendLog('promise_error'); });

  /* 버튼·입력 기능 실행 (값은 읽지 않는다) */
  var CLICK = { reset: 'calc_reset', 'carbon-sync': 'carbon_run', 'log-reset': 'record_reset',
                'tm-toggle': 'timer_toggle', share: 'share_used' };
  var CHANGE = { appliance: 'calc_run', watts: 'calc_run', rate: 'calc_run', hours: 'calc_run', saving: 'calc_run',
                 'carbon-kwh': 'carbon_run', 'carbon-factor': 'carbon_run' };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (!b) return;
    var go = b.classList.contains('tab') ? b.id.replace('tab-', '') : b.dataset.go;
    if (go) { if (go !== currentPage()) window.sendLog('tab_view', { page: go }); }
    else if (Object.prototype.hasOwnProperty.call(CLICK, b.id)) window.sendLog(CLICK[b.id]);
  }, true);
  document.addEventListener('change', function (e) {
    var id = e.target.id;
    if (Object.prototype.hasOwnProperty.call(CHANGE, id)) window.sendLog(CHANGE[id]);
  }, true);

  /* 페이지 접속 + 수집 안내 문구 */
  document.addEventListener('DOMContentLoaded', function () {
    window.sendLog('page_view', { durationMs: performance.now() });
    var foot = document.querySelectorAll('.foot');
    if (foot.length) foot[foot.length - 1].appendChild(document.createTextNode(
      ' 이와 별도로, 서비스 개선을 위해 기능 실행·오류 발생 시각 등의 이용 기록은 서버에 수집합니다. 입력값은 보내지 않습니다.'));
  });
})();
