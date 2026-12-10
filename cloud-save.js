/*!
 * Evolve Cloud Save
 * GitHub Pages 前端 + 私有 Gist 存档同步
 * License: MPL-2.0 (same as Evolve)
 *
 * 设计要点：
 *  - Token / Gist ID 只存在本机浏览器 localStorage，不进仓库
 *  - 上传/下载都走浏览器直连 api.github.com（已开启 CORS）
 *  - 冲突不静默覆盖：云端与本地不一致时弹横幅让你选
 */
(function () {
  'use strict';

  var FILE = 'evolve-save.txt';
  var API = 'https://api.github.com';
  var AUTO_MS = 180000; // 3 分钟

  var K = {
    token: 'evolveCloud.token',
    gist: 'evolveCloud.gistId',
    hash: 'evolveCloud.lastHash',
    syncAt: 'evolveCloud.lastSyncAt',
    auto: 'evolveCloud.auto',
    login: 'evolveCloud.login'
  };

  /* ---------------- 配置存取 ---------------- */

  function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function set(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }

  var cfg = {
    token: function () { return get(K.token); },
    gist: function () { return get(K.gist); },
    hash: function () { return get(K.hash); },
    auto: function () { return get(K.auto) !== '0'; },
    ready: function () { return !!(get(K.token) && get(K.gist)); }
  };

  /* ---------------- GitHub API ---------------- */

  function api(path, opts) {
    opts = opts || {};
    var headers = {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'Bearer ' + cfg.token(),
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body
    }).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) {}
        if (!res.ok) {
          var msg = (data && data.message) || (res.status + ' ' + res.statusText);
          if (res.status === 401) msg = 'Token 无效或已过期';
          if (res.status === 404) msg = 'Gist 不存在，或 Token 没有 gist 权限';
          if (res.status === 403) msg = '被 GitHub 拒绝（可能是限流或权限不足）';
          var err = new Error(msg);
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function sha256(str) {
    if (!(window.crypto && crypto.subtle)) return Promise.resolve('len:' + str.length + ':' + str.slice(0, 64));
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    });
  }

  /* ---------------- 游戏接口 ---------------- */

  function gameReady() {
    return typeof window.exportGame === 'function' && typeof window.importGame === 'function';
  }

  function waitForGame() {
    return new Promise(function (resolve) {
      var n = 0;
      (function poll() {
        if (gameReady()) return resolve(true);
        if (++n > 240) return resolve(false); // 最多等 60s
        setTimeout(poll, 250);
      })();
    });
  }

  function currentSave() {
    if (!gameReady()) return null;
    try {
      var s = window.exportGame();
      if (!s || typeof s !== 'string') return null;
      if (/not available/i.test(s)) return null;   // 特殊创建阶段禁止导出
      if (!/^[A-Za-z0-9+/=\r\n]{200,}$/.test(s)) return null;
      return s.replace(/\s+/g, '');
    } catch (e) {
      return null;
    }
  }

  /* ---------------- 远端读写 ---------------- */

  function fetchRemote() {
    return api('/gists/' + cfg.gist()).then(function (g) {
      var f = g.files && g.files[FILE];
      return {
        content: f ? (f.content || '') : '',
        updated: g.updated_at,
        url: g.html_url
      };
    });
  }

  function createGist(save) {
    return api('/gists', {
      method: 'POST',
      body: JSON.stringify({
        description: 'Evolve cloud save',
        public: false,
        files: (function () { var o = {}; o[FILE] = { content: save }; return o; })()
      })
    });
  }

  /* ---------------- UI ---------------- */

  var ui = {};
  var statusTimer = null;

  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }

  function fmtTime(ts) {
    if (!ts) return '—';
    var d = /^\d+$/.test(String(ts)) ? new Date(Number(ts)) : new Date(ts);
    if (isNaN(d.getTime())) return '—';
    function p(n) { return ('0' + n).slice(-2); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function setStatus(msg, isErr) {
    if (!ui.status) return;
    ui.status.textContent = msg;
    ui.status.style.color = isErr ? '#ff6b6b' : '#9ad';
  }

  function flash(msg, isErr) {
    setStatus(msg, isErr);
    clearTimeout(statusTimer);
    statusTimer = setTimeout(refreshStatus, 6000);
  }

  function refreshStatus() {
    if (!ui.status) return;
    if (!cfg.token()) { setStatus('未配置 Token'); return; }
    if (!cfg.gist()) { setStatus('未连接 Gist'); return; }
    var t = get(K.syncAt);
    setStatus('已连接 · 上次同步 ' + fmtTime(t));
  }

  function buildUI() {
    var style = document.createElement('style');
    style.textContent = [
      '.ecs-fab{position:fixed;right:18px;bottom:18px;width:48px;height:48px;border-radius:50%;',
      'background:#3a4a5a;color:#fff;border:none;font-size:20px;cursor:pointer;z-index:999999;',
      'box-shadow:0 2px 10px rgba(0,0,0,.4)}',
      '.ecs-fab.on{background:#2e7d54}',
      '.ecs-fab .dot{position:absolute;top:6px;right:6px;width:9px;height:9px;border-radius:50%;background:#ff5252}',
      '.ecs-panel{position:fixed;right:18px;bottom:78px;width:330px;max-width:calc(100vw - 36px);',
      'background:#20262b;color:#dfe6ea;border:1px solid #3a4a5a;border-radius:10px;padding:14px;',
      'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif;',
      'z-index:999999;box-shadow:0 6px 24px rgba(0,0,0,.5);display:none}',
      '.ecs-panel.open{display:block}',
      '.ecs-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-weight:600;font-size:14px}',
      '.ecs-x{background:none;border:none;color:#8fa3b0;font-size:18px;cursor:pointer;line-height:1}',
      '.ecs-row{display:flex;gap:6px;margin:6px 0}',
      '.ecs-row input{flex:1;min-width:0;background:#151a1e;border:1px solid #3a4a5a;color:#dfe6ea;border-radius:6px;padding:5px 7px;font-size:12px}',
      '.ecs-btn{background:#33414d;border:1px solid #46596a;color:#dfe6ea;border-radius:6px;padding:5px 9px;cursor:pointer;font-size:12px;white-space:nowrap}',
      '.ecs-btn:hover{background:#3d4e5c}',
      '.ecs-btn.pri{background:#2e7d54;border-color:#3a9a68}',
      '.ecs-sep{height:1px;background:#33414d;margin:10px 0}',
      '.ecs-lab{color:#8fa3b0;font-size:11px;margin-top:8px}',
      '.ecs-note{color:#7c8c98;font-size:11px;margin-top:8px}',
      '.ecs-code{font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#9ad;word-break:break-all}',
      '.ecs-banner{position:fixed;left:50%;top:14px;transform:translateX(-50%);background:#2b3540;color:#e8eef2;',
      'border:1px solid #46596a;border-radius:8px;padding:10px 14px;z-index:1000000;font:13px/1.5 -apple-system,sans-serif;',
      'box-shadow:0 6px 24px rgba(0,0,0,.45);display:flex;gap:10px;align-items:center;flex-wrap:wrap;max-width:92vw}'
    ].join('');
    document.head.appendChild(style);

    var dot = el('span', { class: 'dot' });
    var fab = el('button', { class: 'ecs-fab', title: '云存档', onclick: togglePanel }, [document.createTextNode('☁'), dot]);

    var tokenInput = el('input', { type: 'password', placeholder: 'GitHub Token (gist 权限)', value: cfg.token() });
    var gistInput = el('input', { type: 'text', placeholder: '同步码 / Gist ID', value: cfg.gist() });
    var status = el('div', { class: 'ecs-lab' });
    var syncLine = el('div', { class: 'ecs-note', html: '同步码：<span class="ecs-code">' + (cfg.gist() || '未创建') + '</span>' });

    var panel = el('div', { class: 'ecs-panel' }, [
      el('div', { class: 'ecs-h' }, [
        document.createTextNode('☁ 云存档（私有 Gist）'),
        el('button', { class: 'ecs-x', onclick: togglePanel, text: '×' })
      ]),
      status,
      el('div', { class: 'ecs-row' }, [
        el('button', { class: 'ecs-btn pri', text: '立即上传', onclick: onUpload }),
        el('button', { class: 'ecs-btn', text: '立即拉取', onclick: onDownload })
      ]),
      el('div', { class: 'ecs-sep' }),
      el('div', { class: 'ecs-lab', text: '1. GitHub Token（只存本机，fine-grained 只需 Gists: Read and write）' }),
      el('div', { class: 'ecs-row' }, [
        tokenInput,
        el('button', { class: 'ecs-btn', text: '验证', onclick: function () { onSaveToken(tokenInput.value); } })
      ]),
      el('div', { class: 'ecs-lab', text: '2. 同步码（Gist ID）：本机新建，或在其它设备上填同一个' }),
      el('div', { class: 'ecs-row' }, [
        gistInput,
        el('button', { class: 'ecs-btn', text: '连接', onclick: function () { onConnect(gistInput.value); } }),
        el('button', { class: 'ecs-btn', text: '新建', onclick: onCreate })
      ]),
      syncLine,
      el('div', { class: 'ecs-row' }, [
        el('label', { style: 'display:flex;align-items:center;gap:6px;cursor:pointer' }, [
          (function () {
            var cb = el('input', { type: 'checkbox' });
            cb.checked = cfg.auto();
            cb.addEventListener('change', function () { set(K.auto, cb.checked ? '1' : '0'); flash(cb.checked ? '已开启自动同步' : '已关闭自动同步'); });
            return cb;
          })(),
          document.createTextNode('自动同步（每 3 分钟 / 切后台时）')
        ])
      ]),
      el('div', { class: 'ecs-note', text: '提示：Token 存在本机 localStorage，不会写进网页或仓库。换设备时重新填一次 Token 和同步码即可。' })
    ]);

    document.body.appendChild(fab);
    document.body.appendChild(panel);
    ui = { fab: fab, dot: dot, panel: panel, status: status, tokenInput: tokenInput, gistInput: gistInput, syncLine: syncLine };
    refreshStatus();
  }

  function togglePanel() {
    if (!ui.panel) return;
    ui.panel.classList.toggle('open');
    if (ui.panel.classList.contains('open')) {
      ui.tokenInput.value = cfg.token();
      ui.gistInput.value = cfg.gist();
      refreshStatus();
    }
  }

  function updateFab() {
    if (!ui.fab) return;
    var ok = cfg.ready();
    ui.fab.classList.toggle('on', ok);
    ui.dot.style.display = ok ? 'none' : 'block';
  }

  /* ---------------- 动作 ---------------- */

  function onSaveToken(v) {
    v = (v || '').trim();
    if (!v) { flash('Token 不能为空', true); return; }
    set(K.token, v);
    api('/user').then(function (u) {
      set(K.login, u.login);
      flash('Token 有效：' + u.login);
      updateFab();
      refreshStatus();
    }).catch(function (e) {
      set(K.token, '');
      flash('验证失败：' + e.message, true);
    });
  }

  function onConnect(id) {
    id = (id || '').trim();
    if (!id) { flash('请填同步码 / Gist ID', true); return; }
    if (!cfg.token()) { flash('先填并验证 Token', true); return; }
    set(K.gist, id);
    fetchRemote().then(function (r) {
      ui.syncLine.innerHTML = '同步码：<span class="ecs-code">' + id + '</span>';
      if (!r.content) {
        flash('已连接（云端为空），点“立即上传”写入本地存档');
      } else {
        flash('已连接 · 云端更新于 ' + fmtTime(r.updated));
        checkRemote(true);
      }
      updateFab();
    }).catch(function (e) {
      set(K.gist, '');
      flash('连接失败：' + e.message, true);
    });
  }

  function onCreate() {
    if (!cfg.token()) { flash('先填并验证 Token', true); return; }
    var save = currentSave();
    if (!save) { flash('游戏还没加载完，稍等再试', true); return; }
    if (cfg.gist() && !confirm('已经有一个同步码，确定要新建并替换吗？')) return;
    createGist(save).then(function (g) {
      set(K.gist, g.id);
      set(K.syncAt, Date.now());
      sha256(save).then(function (h) { set(K.hash, h); });
      ui.gistInput.value = g.id;
      ui.syncLine.innerHTML = '同步码：<span class="ecs-code">' + g.id + '</span>';
      updateFab();
      flash('已创建私有 Gist，同步码已生成');
    }).catch(function (e) {
      flash('创建失败：' + e.message, true);
    });
  }

  function onUpload() {
    if (!cfg.ready()) { flash('先完成 Token + 同步码配置', true); return; }
    var save = currentSave();
    if (!save) { flash('当前状态无法导出存档（例如自定义种族创建中）', true); return; }
    api('/gists/' + cfg.gist(), {
      method: 'PATCH',
      body: JSON.stringify({ files: (function () { var o = {}; o[FILE] = { content: save }; return o; })() })
    }).then(function () {
      set(K.syncAt, Date.now());
      return sha256(save);
    }).then(function (h) {
      set(K.hash, h);
      flash('已上传（' + Math.round(save.length / 1024) + ' KB）');
    }).catch(function (e) {
      flash('上传失败：' + e.message, true);
    });
  }

  function onDownload() {
    if (!cfg.ready()) { flash('先完成 Token + 同步码配置', true); return; }
    fetchRemote().then(function (r) {
      if (!r.content) { flash('云端还没有存档', true); return; }
      if (!confirm('用云端存档覆盖本地并刷新页面？\n云端更新于 ' + fmtTime(r.updated))) return;
      applyRemote(r.content);
    }).catch(function (e) {
      flash('拉取失败：' + e.message, true);
    });
  }

  function applyRemote(content) {
    sha256(content).then(function (h) {
      set(K.hash, h);
      set(K.syncAt, Date.now());
      window.importGame(content);
    });
  }

  /* ---------------- 冲突横幅 ---------------- */

  function banner(text, actions) {
    var old = document.querySelector('.ecs-banner');
    if (old) old.remove();
    var box = el('div', { class: 'ecs-banner' }, [el('span', { text: text })]);
    actions.forEach(function (a) {
      box.appendChild(el('button', { class: 'ecs-btn' + (a.pri ? ' pri' : ''), text: a.label, onclick: function () { box.remove(); a.fn(); } }));
    });
    box.appendChild(el('button', { class: 'ecs-btn', text: '稍后', onclick: function () { box.remove(); } }));
    document.body.appendChild(box);
  }

  function checkRemote(manual) {
    if (!cfg.ready()) return;
    fetchRemote().then(function (r) {
      if (!r.content) {
        if (manual) flash('云端为空，可点“立即上传”');
        return;
      }
      return sha256(r.content).then(function (h) {
        if (h === cfg.hash()) {
          if (manual) flash('本地与云端一致');
          return;
        }
        banner('云端存档与本地不一致（云端更新于 ' + fmtTime(r.updated) + '）', [
          { label: '加载云端', pri: true, fn: function () { applyRemote(r.content); } },
          { label: '用本地覆盖', fn: function () { onUpload(); } }
        ]);
      });
    }).catch(function (e) {
      flash('检查云端失败：' + e.message, true);
    });
  }

  /* ---------------- 自动同步 ---------------- */

  var autoTimer = null;

  function autoPush() {
    if (!cfg.auto() || !cfg.ready()) return;
    var save = currentSave();
    if (!save) return;
    sha256(save).then(function (h) {
      if (h === cfg.hash()) return;
      return api('/gists/' + cfg.gist(), {
        method: 'PATCH',
        body: JSON.stringify({ files: (function () { var o = {}; o[FILE] = { content: save }; return o; })() })
      }).then(function () {
        set(K.hash, h);
        set(K.syncAt, Date.now());
        setStatus('已自动上传 · ' + fmtTime(Date.now()));
      });
    }).catch(function (e) {
      setStatus('自动上传失败：' + e.message, true);
    });
  }

  function startTimers() {
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = setInterval(autoPush, AUTO_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') autoPush();
    });
    window.addEventListener('pagehide', autoPush);
  }

  /* ---------------- 启动 ---------------- */

  function boot() {
    buildUI();
    updateFab();
    waitForGame().then(function (ok) {
      if (!ok) { setStatus('游戏未加载完成'); return; }
      startTimers();
      if (cfg.ready()) setTimeout(function () { checkRemote(false); }, 3500);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.EvolveCloud = {
    status: function () { return { token: !!cfg.token(), gist: cfg.gist(), hash: cfg.hash(), auto: cfg.auto() }; },
    upload: onUpload,
    download: onDownload,
    check: checkRemote
  };
})();
