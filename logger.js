/* 에코와트 로그 수집. 실패해도 서비스 기능에는 영향을 주지 않는다. */
(function () {
  'use strict';
  /* 아래 값은 브라우저에 공개돼도 되는 값만 넣는다. secret / service_role 키는 절대 넣지 않는다. */
  var cfg = Object.assign({
    url: '',              // 예: https://abcdefgh.supabase.co  (비어 있으면 로그 수집 꺼짐)
    publishableKey: '',   // sb_publishable_...
    turnstileSiteKey: ''  // Cloudflare Turnstile site key (공개 키)
  }, window.ECOWATT_LOG_CONFIG || {});
  var SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm';

  window.sendLog = function () {};
  if (!cfg.url || !cfg.publishableKey || /^sb_secret_/.test(cfg.publishableKey)) return;

  var queue = [], timer = null, client = null, token = null, expiresAt = 0;
  var pausedUntil = 0, sending = false, total = 0, errors = 0, last = {};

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
      queue.push(row);
      if (queue.length > 30) queue.shift();
      schedule(1500);
    } catch (e) { /* 로그 때문에 기능이 멈추면 안 된다 */ }
  };

  function schedule(ms) {
    if (!timer) timer = setTimeout(function () { timer = null; flush(); }, ms);
  }

  function captcha() {
    if (!cfg.turnstileSiteKey) return Promise.resolve(undefined);
    return new Promise(function (resolve, reject) {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9999';
      var done = function (fn, v) { clearTimeout(to); setTimeout(function () { box.remove(); }, 0); fn(v); };
      var to = setTimeout(function () { done(reject); }, 30000);
      var render = function () {
        try {
          document.body.appendChild(box);
          window.turnstile.render(box, {
            sitekey: cfg.turnstileSiteKey, appearance: 'interaction-only',
            callback: function (t) { done(resolve, t); },
            'error-callback': function () { done(reject); }
          });
        } catch (e) { done(reject); }
      };
      if (window.turnstile) return render();
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.onload = render;
      s.onerror = function () { done(reject); };
      document.head.appendChild(s);
    });
  }

  /* 저장된 익명 세션을 재사용하고, 없을 때만 새로 만든다 */
  async function getToken() {
    if (token && Date.now() < expiresAt - 60000) return token;
    if (!client) {
      var sdk = await import(SDK);
      client = sdk.createClient(cfg.url, cfg.publishableKey, {
        auth: { storageKey: 'ecowatt-log-auth', detectSessionInUrl: false }
      });
    }
    var session = (await client.auth.getSession()).data.session;
    if (!session) {
      var captchaToken = await captcha();
      var res = await client.auth.signInAnonymously({ options: { captchaToken: captchaToken } });
      if (res.error) throw res.error;
      session = res.data.session;
    }
    token = session.access_token;
    expiresAt = session.expires_at * 1000;
    return token;
  }

  function post(batch, jwt) {
    var ctl = window.AbortController ? new AbortController() : null;
    if (ctl) setTimeout(function () { ctl.abort(); }, 5000);
    return fetch(cfg.url + '/functions/v1/collect-log', {
      method: 'POST', keepalive: true, signal: ctl ? ctl.signal : undefined,
      headers: { apikey: cfg.publishableKey, Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: batch })
    });
  }

  async function flush() {
    if (sending || !queue.length) return;
    if (Date.now() < pausedUntil) return schedule(pausedUntil - Date.now());
    sending = true;
    try {
      var jwt = await getToken();
      var batch = queue.splice(0, 10);
      var res = await post(batch, jwt);
      if (res.status === 429) pausedUntil = Date.now() + 60000;
      else if (res.status === 401) {
        token = null;
        await client.auth.signOut({ scope: 'local' });
        pausedUntil = Date.now() + 60000;
      }
    } catch (e) {
      pausedUntil = Date.now() + 300000; // 로그인·네트워크 실패: 5분 쉼
    }
    sending = false;
    if (queue.length) schedule(1500);
  }

  /* 화면을 떠날 때 남은 로그 전송 (이미 로그인된 경우만) */
  window.addEventListener('pagehide', function () {
    if (token && queue.length && Date.now() >= pausedUntil) post(queue.splice(0, 10), token).catch(function () {});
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
      ' 서비스 개선을 위해 익명 인증으로 기능 실행·오류 발생 시각 등의 이용 기록을 수집하며, 입력값은 보내지 않습니다.'));
  });
})();
