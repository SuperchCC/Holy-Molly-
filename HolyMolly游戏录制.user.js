// ==UserScript==
// @name         Holy Molly 游戏窗口录制
// @namespace    https://studio.holymolly.ai/
// @version      1.0.0
// @description  在 Holy Molly Studio 项目页只录游戏窗口画面，停止后自动下载视频文件
// @match        https://studio.holymolly.ai/*
// @match        https://*.holymolly.ai/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
//
// 用法：
//   1. 页面右上角出现「游戏窗口录制」面板，红框就是将要录制的范围。
//   2. 点「开始录制」，在浏览器弹窗里选「当前标签页」(This tab) 再点共享。
//   3. 停止：点「停止并保存」、按 Alt+R，或点浏览器顶部的「停止共享」。
//   4. 视频自动下载到浏览器的下载文件夹。
//
// 也可以把本文件内容整段粘贴到控制台直接运行（刷新页面后需要重新粘贴）。

(function () {
  'use strict';

  if (window.__hmGameRecorder) return;

  var BITRATE = 10 * 1000 * 1000;
  var MIME_CANDIDATES = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];

  var S = {
    region: null,        // { type: 'element', el } 或 { type: 'rect', x, y, w, h }（视口 CSS 像素）
    fps: 30,
    withAudio: true,
    recording: false,
    stream: null,
    video: null,
    canvas: null,
    ctx: null,
    recorder: null,
    chunks: [],
    rafId: 0,
    fallbackTimer: 0,
    clockTimer: 0,
    startedAt: 0,
    lastDraw: 0,
    frames: 0,
    lastBlob: null,
    lastName: ''
  };

  // ---------- 界面 ----------

  var CSS = [
    '.wrap { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;',
    '  font: 13px/1.5 "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #e8ecf3; }',
    '.panel { position: absolute; top: 64px; right: 16px; width: 232px; pointer-events: auto; box-sizing: border-box;',
    '  background: rgba(17, 21, 29, .95); border: 1px solid rgba(255, 255, 255, .12); border-radius: 10px;',
    '  box-shadow: 0 10px 30px rgba(0, 0, 0, .5); padding: 10px 12px 12px; user-select: none; }',
    '.panel.collapsed { width: auto; }',
    '.panel.collapsed .body { display: none; }',
    '.hd { display: flex; align-items: center; gap: 8px; cursor: move; }',
    '.dot { width: 8px; height: 8px; border-radius: 50%; background: #5b6577; flex: none; }',
    '.rec .dot { background: #ff3b3b; }',
    '.title { flex: 1; font-weight: 600; white-space: nowrap; }',
    '.status { margin: 6px 0 2px; color: #9aa6b8; font-size: 12px; min-height: 18px; word-break: break-all; }',
    '.row { display: flex; gap: 8px; margin-top: 8px; align-items: center; }',
    'button { flex: 1; height: 30px; box-sizing: border-box; border-radius: 7px; border: 1px solid rgba(255, 255, 255, .14);',
    '  background: #232a38; color: #e8ecf3; cursor: pointer; font: inherit; padding: 0 8px; }',
    'button:hover { background: #2c3547; }',
    'button.primary { background: #2f6bff; border-color: #2f6bff; font-weight: 600; }',
    'button.primary:hover { background: #4479ff; }',
    'button.danger { background: #e5484d; border-color: #e5484d; font-weight: 600; }',
    'button.danger:hover { background: #f0555a; }',
    '.mini { flex: none; width: 22px; height: 22px; padding: 0; line-height: 1; }',
    '.opts { justify-content: space-between; font-size: 12px; color: #b8c2d2; }',
    '.opts label { display: flex; align-items: center; gap: 5px; cursor: pointer; }',
    'select { height: 26px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, .14); background: #232a38; color: #e8ecf3; font: inherit; }',
    '.hint { margin-top: 8px; font-size: 11px; color: #7d8798; }',
    '.frame { position: absolute; display: none; box-sizing: border-box; outline: 2px solid #ff3b3b; outline-offset: 2px; border-radius: 2px; }',
    '.sel { position: absolute; inset: 0; display: none; pointer-events: auto; cursor: crosshair; background: rgba(0, 0, 0, .3); }',
    '.selbox { position: absolute; box-sizing: border-box; border: 2px dashed #ffd33d; background: rgba(255, 211, 61, .12); }'
  ].join('\n');

  var host = document.createElement('div');
  host.id = 'hm-game-recorder';
  var root = host.attachShadow({ mode: 'open' });
  try {
    var sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch (e) {
    var st = document.createElement('style');
    st.textContent = CSS;
    root.appendChild(st);
  }

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  var wrap = h('div', 'wrap');
  var frame = h('div', 'frame');
  var sel = h('div', 'sel');
  var panel = h('div', 'panel');
  var hd = h('div', 'hd');
  var dot = h('span', 'dot');
  var title = h('span', 'title', '游戏窗口录制');
  var mini = h('button', 'mini', '–');
  mini.title = '收起 / 展开';
  hd.appendChild(dot);
  hd.appendChild(title);
  hd.appendChild(mini);

  var body = h('div', 'body');
  var status = h('div', 'status', '正在识别游戏区域…');
  var row1 = h('div', 'row');
  var btnStart = h('button', 'primary', '开始录制');
  var btnStop = h('button', 'danger', '停止并保存');
  row1.appendChild(btnStart);
  row1.appendChild(btnStop);
  var row2 = h('div', 'row');
  var btnSelect = h('button', '', '框选区域');
  var btnAuto = h('button', '', '自动识别');
  row2.appendChild(btnSelect);
  row2.appendChild(btnAuto);
  var row3 = h('div', 'row opts');
  var lblAudio = h('label');
  var chkAudio = h('input');
  chkAudio.type = 'checkbox';
  chkAudio.checked = true;
  lblAudio.appendChild(chkAudio);
  lblAudio.appendChild(document.createTextNode('同时录声音'));
  var lblFps = h('label');
  lblFps.appendChild(document.createTextNode('帧率'));
  var selFps = h('select');
  [30, 60].forEach(function (n) {
    var o = h('option', '', String(n));
    o.value = String(n);
    selFps.appendChild(o);
  });
  lblFps.appendChild(selFps);
  row3.appendChild(lblAudio);
  row3.appendChild(lblFps);
  var hint = h('div', 'hint', '停止：Alt+R，或点浏览器顶部的「停止共享」');
  body.appendChild(status);
  body.appendChild(row1);
  body.appendChild(row2);
  body.appendChild(row3);
  body.appendChild(hint);
  panel.appendChild(hd);
  panel.appendChild(body);
  wrap.appendChild(frame);
  wrap.appendChild(sel);
  wrap.appendChild(panel);
  root.appendChild(wrap);
  (document.documentElement || document.body).appendChild(host);

  var collapsed = false;

  function setStatus(text) { status.textContent = text; }

  function updateUI() {
    var rec = S.recording;
    panel.classList.toggle('rec', rec);
    btnStart.style.display = rec ? 'none' : '';
    btnStop.style.display = rec ? '' : 'none';
    row2.style.display = rec ? 'none' : '';
    row3.style.display = rec ? 'none' : '';
    hint.style.display = rec ? 'none' : '';
    if (!rec) title.textContent = '游戏窗口录制';
    updateFrame();
  }

  function updateClock() {
    var s = Math.floor((Date.now() - S.startedAt) / 1000);
    var mm = (s < 600 ? '0' : '') + Math.floor(s / 60);
    var ss = (s % 60 < 10 ? '0' : '') + (s % 60);
    title.textContent = '录制中 ' + mm + ':' + ss;
  }

  // ---------- 录制区域 ----------

  function regionRect() {
    var r = S.region;
    if (!r) return null;
    var x, y, w, hh;
    if (r.type === 'element') {
      if (!r.el.isConnected) return null;
      var b = r.el.getBoundingClientRect();
      x = b.left; y = b.top; w = b.width; hh = b.height;
    } else {
      x = r.x; y = r.y; w = r.w; hh = r.h;
    }
    var vw = window.innerWidth, vh = window.innerHeight;
    var x1 = Math.max(0, Math.min(vw, x)), y1 = Math.max(0, Math.min(vh, y));
    var x2 = Math.max(0, Math.min(vw, x + w)), y2 = Math.max(0, Math.min(vh, y + hh));
    w = x2 - x1; hh = y2 - y1;
    return (w > 8 && hh > 8) ? { x: x1, y: y1, w: w, h: hh } : null;
  }

  function describeRegion() {
    var r = regionRect();
    if (!r) return '未设置';
    return Math.round(r.w) + '×' + Math.round(r.h) + (S.region.type === 'element' ? '（自动识别）' : '（手动框选）');
  }

  function updateFrame() {
    var r = (S.recording || collapsed) ? null : regionRect();
    if (!r) { frame.style.display = 'none'; return; }
    frame.style.display = 'block';
    frame.style.left = r.x + 'px';
    frame.style.top = r.y + 'px';
    frame.style.width = r.w + 'px';
    frame.style.height = r.h + 'px';
  }

  function collectCandidates() {
    var out = [];
    function walk(rootNode, ox, oy, sc, depth) {
      if (depth > 4) return;
      var nodes;
      try { nodes = rootNode.querySelectorAll('canvas, video, iframe, embed, object'); } catch (e) { return; }
      Array.prototype.forEach.call(nodes, function (el) {
        var b = el.getBoundingClientRect();
        if (b.width < 120 || b.height < 120) return;
        try {
          var cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
        } catch (e) {}
        var x = ox + b.left * sc, y = oy + b.top * sc;
        out.push({ el: el, x: x, y: y, w: b.width * sc, h: b.height * sc });
        if (el.tagName === 'IFRAME') {
          var doc = null;
          try { doc = el.contentDocument; } catch (e) {}
          if (doc) {
            var k = el.clientWidth ? b.width / el.clientWidth : 1;
            walk(doc, x, y, sc * k, depth + 1);
          }
        }
      });
      var all;
      try { all = rootNode.querySelectorAll('*'); } catch (e) { return; }
      Array.prototype.forEach.call(all, function (el) {
        if (el.shadowRoot) walk(el.shadowRoot, ox, oy, sc, depth + 1);
      });
    }
    walk(document, 0, 0, 1, 0);
    return out;
  }

  function findGameElement() {
    var vw = window.innerWidth, vh = window.innerHeight;
    var best = null, bestScore = 0;
    collectCandidates().forEach(function (c) {
      if (c.x + c.w <= 0 || c.y + c.h <= 0 || c.x >= vw || c.y >= vh) return;
      var ratio = c.h / c.w;
      var score = c.w * c.h;
      if (ratio >= 1.2 && ratio <= 2.4) score *= 2;          // 竖屏游戏画面
      if (c.el.tagName === 'CANVAS' || c.el.tagName === 'IFRAME') score *= 1.25;
      if (score > bestScore) { bestScore = score; best = c.el; }
    });
    return best;
  }

  function autoDetect(silent) {
    var el = findGameElement();
    if (el) {
      S.region = { type: 'element', el: el };
      if (!silent) setStatus('已识别游戏区域 ' + describeRegion());
      updateFrame();
      return true;
    }
    if (!silent) setStatus('没找到游戏画面，请点「框选区域」手动框住');
    return false;
  }

  var selecting = false, cancelSelect = null;

  function startSelect() {
    if (S.recording || selecting) return;
    selecting = true;
    sel.style.display = 'block';
    setStatus('按住鼠标拖动，框住游戏画面（Esc 取消）');
    var sx = 0, sy = 0, box = null;
    function cleanup() {
      selecting = false;
      cancelSelect = null;
      sel.style.display = 'none';
      while (sel.firstChild) sel.removeChild(sel.firstChild);
      sel.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
    }
    function onDown(e) {
      if (e.button !== 0) return;
      sx = e.clientX; sy = e.clientY;
      box = h('div', 'selbox');
      sel.appendChild(box);
      e.preventDefault();
    }
    function onMove(e) {
      if (!box) return;
      box.style.left = Math.min(sx, e.clientX) + 'px';
      box.style.top = Math.min(sy, e.clientY) + 'px';
      box.style.width = Math.abs(e.clientX - sx) + 'px';
      box.style.height = Math.abs(e.clientY - sy) + 'px';
    }
    function onUp(e) {
      if (!box) return;
      var x = Math.min(sx, e.clientX), y = Math.min(sy, e.clientY);
      var w = Math.abs(e.clientX - sx), hh = Math.abs(e.clientY - sy);
      cleanup();
      if (w < 16 || hh < 16) { setStatus('区域太小，已取消'); return; }
      S.region = { type: 'rect', x: x, y: y, w: w, h: hh };
      setStatus('已框选区域 ' + describeRegion());
      updateFrame();
    }
    cancelSelect = cleanup;
    sel.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  }

  // ---------- 录制 ----------

  function even(n) {
    n = Math.round(n / 2) * 2;
    return n < 2 ? 2 : n;
  }

  function pickMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    for (var i = 0; i < MIME_CANDIDATES.length; i++) {
      try { if (MediaRecorder.isTypeSupported(MIME_CANDIDATES[i])) return MIME_CANDIDATES[i]; } catch (e) {}
    }
    return '';
  }

  function drawFrame() {
    var v = S.video, c = S.canvas;
    if (!v || !c || v.readyState < 2 || !v.videoWidth) return;
    var r = regionRect();
    if (!r) return;
    var kx = v.videoWidth / window.innerWidth, ky = v.videoHeight / window.innerHeight;
    var x = Math.round(r.x * kx), y = Math.round(r.y * ky);
    var w = Math.round(r.w * kx), hh = Math.round(r.h * ky);
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    if (x + w > v.videoWidth) w = v.videoWidth - x;
    if (y + hh > v.videoHeight) hh = v.videoHeight - y;
    if (w < 1 || hh < 1) return;
    try { S.ctx.drawImage(v, x, y, w, hh, 0, 0, c.width, c.height); } catch (e) {}
    S.frames++;
    S.lastDraw = performance.now();
  }

  function loop() {
    if (!S.recording) return;
    drawFrame();
    S.rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (S.recording) return Promise.resolve();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setStatus('当前浏览器不支持屏幕录制，请用 Chrome 或 Edge');
      return Promise.resolve();
    }
    if (!S.region && !autoDetect(false)) return Promise.resolve();
    if (!regionRect()) {
      setStatus('游戏区域不在可见范围内，请重新框选');
      return Promise.resolve();
    }

    setStatus('请在弹窗里选「当前标签页」并点共享…');
    return navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: S.fps } },
      audio: S.withAudio,
      preferCurrentTab: true,
      surfaceSwitching: 'exclude'
    }).then(function (stream) {
      var track = stream.getVideoTracks()[0];
      var surface = '';
      try { surface = (track.getSettings && track.getSettings().displaySurface) || ''; } catch (e) {}
      if (surface && surface !== 'browser') {
        stream.getTracks().forEach(function (t) { t.stop(); });
        setStatus('你选的不是「当前标签页」，请重新开始并选择当前标签页');
        return;
      }
      var video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      return new Promise(function (resolve, reject) {
        video.onloadedmetadata = resolve;
        video.onerror = function () { reject(new Error('画面流加载失败')); };
      }).then(function () {
        return video.play();
      }).then(function () {
        var rect = regionRect();
        var kx = video.videoWidth / window.innerWidth, ky = video.videoHeight / window.innerHeight;
        var canvas = document.createElement('canvas');
        canvas.width = even(rect.w * kx);
        canvas.height = even(rect.h * ky);
        var ctx = canvas.getContext('2d', { alpha: false });
        S.stream = stream;
        S.video = video;
        S.canvas = canvas;
        S.ctx = ctx;
        S.chunks = [];
        S.frames = 0;
        drawFrame();

        var out = canvas.captureStream(S.fps);
        stream.getAudioTracks().forEach(function (t) { out.addTrack(t); });
        var mime = pickMime();
        var opts = { videoBitsPerSecond: BITRATE };
        if (mime) opts.mimeType = mime;
        var rec = new MediaRecorder(out, opts);
        rec.ondataavailable = function (e) { if (e.data && e.data.size > 0) S.chunks.push(e.data); };
        rec.onstop = finish;
        track.addEventListener('ended', function () { stop('共享已结束'); });

        S.recorder = rec;
        S.recording = true;
        S.startedAt = Date.now();
        rec.start(1000);
        loop();
        S.fallbackTimer = setInterval(function () {
          if (performance.now() - S.lastDraw > 250) drawFrame();
        }, 250);
        S.clockTimer = setInterval(updateClock, 500);
        updateClock();
        updateUI();
        var msg = '正在录制 ' + canvas.width + '×' + canvas.height + ' · ' + S.fps + 'fps · ' +
          (stream.getAudioTracks().length ? '含声音' : '无声音');
        var aspect = Math.abs(video.videoWidth / video.videoHeight - window.innerWidth / window.innerHeight);
        if (aspect > 0.02) msg += ' · 画面比例与页面不一致，可能没录对位置';
        setStatus(msg);
      });
    }).catch(function (e) {
      if (S.stream) S.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e2) {} });
      S.stream = null; S.video = null; S.canvas = null; S.ctx = null; S.recorder = null;
      S.recording = false;
      updateUI();
      var name = e && e.name;
      setStatus(name === 'NotAllowedError' ? '已取消共享，未开始录制' : '无法开始录制：' + (e && e.message ? e.message : e));
    });
  }

  function stop(reason) {
    if (!S.recording) return;
    S.recording = false;
    cancelAnimationFrame(S.rafId);
    clearInterval(S.fallbackTimer);
    clearInterval(S.clockTimer);
    if (reason) setStatus(reason + '，正在保存…');
    updateUI();
    try {
      if (S.recorder && S.recorder.state !== 'inactive') S.recorder.stop();
      else finish();
    } catch (e) {
      finish();
    }
  }

  function stamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function fmtSize(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function finish() {
    var type = (S.recorder && S.recorder.mimeType) || 'video/webm';
    var blob = new Blob(S.chunks, { type: type.split(';')[0] });
    S.chunks = [];
    if (S.stream) S.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    S.stream = null; S.video = null; S.canvas = null; S.ctx = null; S.recorder = null;
    updateUI();
    if (!blob.size) { setStatus('没有录到内容'); return; }
    var name = 'HolyMolly游戏录制_' + stamp() + (type.indexOf('mp4') >= 0 ? '.mp4' : '.webm');
    S.lastBlob = blob;
    S.lastName = name;
    try { download(blob, name); } catch (e) {}
    setStatus('已保存 ' + name + '（' + fmtSize(blob.size) + '）');
  }

  // ---------- 事件 ----------

  btnStart.addEventListener('click', function () { start(); });
  btnStop.addEventListener('click', function () { stop('已停止'); });
  btnSelect.addEventListener('click', startSelect);
  btnAuto.addEventListener('click', function () { if (!S.recording) autoDetect(false); });
  chkAudio.addEventListener('change', function () { S.withAudio = chkAudio.checked; });
  selFps.addEventListener('change', function () { S.fps = Number(selFps.value) || 30; });
  mini.addEventListener('click', function () {
    collapsed = !collapsed;
    panel.classList.toggle('collapsed', collapsed);
    mini.textContent = collapsed ? '+' : '–';
    updateFrame();
  });

  (function dragPanel() {
    var on = false, sx = 0, sy = 0, px = 0, py = 0;
    hd.addEventListener('mousedown', function (e) {
      if (e.target === mini) return;
      var b = panel.getBoundingClientRect();
      on = true; sx = e.clientX; sy = e.clientY; px = b.left; py = b.top;
      e.preventDefault();
    });
    window.addEventListener('mousemove', function (e) {
      if (!on) return;
      var nx = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, px + e.clientX - sx));
      var ny = Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, py + e.clientY - sy));
      panel.style.left = nx + 'px';
      panel.style.top = ny + 'px';
      panel.style.right = 'auto';
    });
    window.addEventListener('mouseup', function () { on = false; });
  })();

  function onKey(e) {
    if (selecting && e.key === 'Escape' && cancelSelect) { cancelSelect(); setStatus('已取消框选'); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'r' || e.key === 'R' || e.code === 'KeyR')) {
      e.preventDefault();
      if (S.recording) stop('已停止'); else start();
    }
  }
  window.addEventListener('keydown', onKey, true);
  // 游戏若在同源 iframe 里，热键也装一份进去
  Array.prototype.forEach.call(document.querySelectorAll('iframe'), function (f) {
    try { f.contentWindow.addEventListener('keydown', onKey, true); } catch (e) {}
  });

  setInterval(updateFrame, 300);

  var tries = 0;
  var boot = setInterval(function () {
    if (S.region || S.recording) { clearInterval(boot); return; }
    if (autoDetect(true)) { clearInterval(boot); setStatus('已识别游戏区域 ' + describeRegion()); return; }
    if (++tries >= 10) {
      clearInterval(boot);
      setStatus('没找到游戏画面，请点「框选区域」手动框住');
    }
  }, 1000);

  updateUI();

  window.__hmGameRecorder = {
    version: '1.0.0',
    start: start,
    stop: function () { stop('已停止'); },
    select: startSelect,
    auto: function () { return autoDetect(false); },
    get recording() { return S.recording; },
    get region() { return regionRect(); },
    get regionKind() { return S.region ? S.region.type : ''; },
    get frames() { return S.frames; },
    get lastBlob() { return S.lastBlob; },
    get lastName() { return S.lastName; }
  };
})();
