/* ---------------------------------------------------------------
 * 客户端守护（两件事，和抽奖那套 build-guard 同源）
 *
 * 1) 版本守护：站点 build 一变，自动提示"发现新版本，正在刷新…"并刷新
 *    —— 12 秒一探、切回前台立刻查、每个 build 只刷一次（sessionStorage）
 *
 * 2) 连接锁：连不上服务器时不要"掉回地球页/白屏卡加载"，
 *    直接盖上全屏提示"连不上服务器 · 正在重试"，
 *    每 4 秒重试 /api/health，连续 2 次失败才盖（避免抖一下就弹），
 *    恢复后自动刷新进游戏。
 * --------------------------------------------------------------- */
(function () {
  'use strict';

  var API = '';                 // 页面在 GitHub Pages、联机在手机隧道时由 index.html 注入
  try { API = (window.__SKATE_API || '').replace(/\/+$/, ''); } catch (e) {}
  function apiUrl(p) { return (API ? API : '') + p; }
  var POLL_MS = 12000;          // 版本轮询
  var HEALTH_MS = 4000;         // 健康检查
  var KEY_LAST = 'skate.reloadedFor';
  var base = null;
  var reloading = false;
  var healthFails = 0;
  var locked = false;

  /* ---------------- 版本守护 ---------------- */
  function getBuild() {
    return fetch(apiUrl('/api/build') + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.build ? String(j.build) : null; })
      .catch(function () { return null; });
  }

  function pill(msg, color) {
    var el = document.getElementById('buildToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'buildToast';
      el.style.cssText = [
        'position:fixed', 'left:50%', 'bottom:34px', 'transform:translateX(-50%)',
        'z-index:99999', 'display:flex', 'align-items:center', 'gap:9px',
        'padding:10px 18px', 'border-radius:999px',
        'background:rgba(12,12,18,.94)', 'color:#eceaf5',
        'border:1px solid rgba(194,136,247,.45)',
        'font:500 13px/1.35 Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
        'box-shadow:0 10px 30px rgba(0,0,0,.55)', 'pointer-events:none',
        'transition:opacity .2s', 'opacity:0', 'white-space:nowrap'
      ].join(';');
      document.body.appendChild(el);
    }
    el.innerHTML = '';
    var dot = document.createElement('span');
    dot.style.cssText = 'width:7px;height:7px;border-radius:50%;background:' + (color || '#c288f7') +
      ';box-shadow:0 0 10px ' + (color || '#c288f7');
    var txt = document.createElement('span');
    txt.textContent = msg;
    el.appendChild(dot);
    el.appendChild(txt);
    requestAnimationFrame(function () { el.style.opacity = '1'; });
    return el;
  }

  function checkVersion() {
    if (reloading || locked) return;
    getBuild().then(function (b) {
      if (!b) return;
      if (base === null) { base = b; return; }
      if (b === base) return;
      var last = sessionStorage.getItem(KEY_LAST);
      if (last === b) return;                 // 这个版本已经刷过了
      reloading = true;
      sessionStorage.setItem(KEY_LAST, b);
      pill('发现新版本，正在刷新…');
      setTimeout(function () { location.reload(); }, 420);
    });
  }

  /* ---------------- 换隧道跟随 ----------------
     页面（Pages）在加载时把 __SKATE_WS 定死了；隧道一换，老页面会一直戳死地址。
     这里定期回读 latest.json，发现地址变了就刷新一次，拿到新地址。 */
  function refreshEndpoint() {
    return fetch('latest.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.base) return false;
        var ws = String(d.base).replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws';
        if (window.__SKATE_WS && ws !== window.__SKATE_WS) { location.reload(); return true; }
        return false;
      })
      .catch(function () { return false; });
  }

  /* ---------------- 排队中 ---------------- */
  function ensureToken() {
    if (/(^|;\s*)skq=/.test(document.cookie)) return;
    var t = (Math.random().toString(16) + Math.random().toString(16)).replace(/[^0-9a-f]/g, '').slice(0, 24);
    document.cookie = 'skq=' + t + '; path=/; max-age=86400';
  }

  function showQueue(q) {
    var el = document.getElementById('queueLock');
    if (!el) {
      el = document.createElement('div');
      el.id = 'queueLock';
      el.style.cssText = [
        'position:fixed', 'left:50%', 'bottom:34px', 'transform:translateX(-50%)',
        'z-index:99997', 'display:flex', 'align-items:center', 'gap:10px',
        'padding:11px 18px', 'border-radius:14px',
        'background:rgba(12,12,18,.95)', 'color:#eceaf5',
        'border:1px solid rgba(194,136,247,.5)',
        'font:500 13px/1.5 Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
        'box-shadow:0 10px 30px rgba(0,0,0,.6)', 'pointer-events:none', 'white-space:nowrap'
      ].join(';');
      document.body.appendChild(el);
    }
    el.innerHTML = '';
    var dot = document.createElement('span');
    dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:#c288f7;box-shadow:0 0 10px #c288f7;animation:skPulse 1.2s ease-in-out infinite';
    var box = document.createElement('div');
    box.innerHTML = '房间已满 ' + q.players + '/' + q.capacity +
      ' · 你排在第 <b style="color:#c288f7">' + q.position + '</b> 位（共 ' + q.waiting + ' 人等待）' +
      '<div style="color:#8d8ba4;font-size:12px;margin-top:2px">有人退出会自动进入，不用刷新</div>';
    el.appendChild(dot);
    el.appendChild(box);
    if (!document.getElementById('skPulse')) {
      var st = document.createElement('style');
      st.id = 'skPulse';
      st.textContent = '@keyframes skPulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1)}}';
      document.head.appendChild(st);
    }
  }

  function hideQueue() {
    var el = document.getElementById('queueLock');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function checkQueue() {
    if (reloading || locked) { hideQueue(); return; }
    fetch(apiUrl('/api/queue') + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (q) {
        if (!q || !q.ok) return;
        if (q.state === 'waiting') showQueue(q); else hideQueue();
      })
      .catch(function () {});
  }

  /* ---------------- 连接锁 ---------------- */
  function showLock(n) {
    var el = document.getElementById('serverLock');
    if (!el) {
      el = document.createElement('div');
      el.id = 'serverLock';
      el.style.cssText = [
        'position:fixed', 'inset:0', 'z-index:99998',
        'display:flex', 'flex-direction:column', 'align-items:center', 'justify-content:center',
        'gap:16px', 'padding:32px', 'text-align:center',
        'background:radial-gradient(circle at 50% 40%,#14121d 0%,#07070a 70%)',
        'color:#eceaf5', 'cursor:progress',
        'font:500 15px/1.6 Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif'
      ].join(';');
      el.innerHTML =
        '<div style="width:46px;height:46px;border-radius:50%;border:3px solid #23202f;' +
        'border-top-color:#c288f7;animation:skSpin 1s linear infinite"></div>' +
        '<div style="font-size:17px;letter-spacing:.02em">连不上服务器</div>' +
        '<div id="serverLockSub" style="color:#8d8ba4;font-size:13px;max-width:320px">' +
        '正在重试…（服务端可能在换隧道地址）</div>' +
        '<div style="color:#6d6b85;font-size:12px">固定入口 ' +
        'https://kkyw666.github.io/bfcm-skate-link/</div>';
      var style = document.createElement('style');
      style.textContent = '@keyframes skSpin{to{transform:rotate(360deg)}}';
      document.head.appendChild(style);
      document.body.appendChild(el);
    }
    var sub = document.getElementById('serverLockSub');
    if (sub) {
      var host = '';
      try { host = new URL(API || location.href).host; } catch (e) {}
      sub.textContent = '第 ' + n + ' 次重试…（服务端可能在换隧道地址）' + (host ? ' · ' + host : '');
    }
  }

  function hideLock() {
    var el = document.getElementById('serverLock');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function checkHealth() {
    if (reloading) return;
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 5000) : null;
    fetch(apiUrl('/api/health') + '?t=' + Date.now(), { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (timer) clearTimeout(timer);
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      })
      .then(function (j) {
        if (!j || !j.ok) throw new Error('bad');
        var wasLocked = locked;
        healthFails = 0;
        locked = false;
        hideLock();
        if (wasLocked) location.reload();     // 服务器回来了，刷新重连
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        healthFails++;
        if (healthFails >= 2) {
          locked = true;
          showLock(healthFails - 1);
          refreshEndpoint();          // 可能是换隧道了：回读 latest.json
        }
      });
  }

  function start() {
    ensureToken();
    checkVersion();
    setInterval(checkVersion, POLL_MS);
    checkHealth();
    setInterval(checkHealth, HEALTH_MS);
    checkQueue();
    setInterval(checkQueue, HEALTH_MS);
    setInterval(refreshEndpoint, 60000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { checkVersion(); checkHealth(); }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
