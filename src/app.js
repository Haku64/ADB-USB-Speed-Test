/**
 * ADB USB 测速工具 — 渲染层逻辑
 * 支持两种运行环境：
 *  1. Electron（window.api 可用）：真实调用 ADB
 *  2. 浏览器预览（无 window.api）：自动降级为模拟演示模式
 */
(function () {
  'use strict';

  // -------------------------------------------------------------------------
  // 工具函数
  // -------------------------------------------------------------------------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function fmtBytes(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return v >= 100 ? `${v.toFixed(0)} ${units[i]}` : `${v.toFixed(1)} ${units[i]}`;
  }

  function fmtRate(bps) {
    if (bps == null || !Number.isFinite(bps)) return '—';
    const mbps = bps / (1024 * 1024);
    if (mbps >= 100) return mbps.toFixed(0);
    if (mbps >= 10) return mbps.toFixed(1);
    return mbps.toFixed(2);
  }

  function fmtDuration(s) {
    if (s == null || !Number.isFinite(s)) return '—';
    s = Math.max(0, Math.floor(s));
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m} 分 ${sec} 秒` : `${sec} 秒`;
  }

  function fmtClock(s) {
    if (s == null || !Number.isFinite(s)) return '—';
    s = Math.max(0, Math.floor(s));
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // -------------------------------------------------------------------------
  // Snackbar
  // -------------------------------------------------------------------------
  let snackTimer = null;
  function snack(msg) {
    const el = $('#snackbar');
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(snackTimer);
    snackTimer = setTimeout(() => el.classList.remove('is-show'), 2600);
  }

  // -------------------------------------------------------------------------
  // 桥接层：Electron 或 模拟
  // -------------------------------------------------------------------------
  const isElectron = !!(window.api && window.api.startTest);

  function makeMock() {
    const listeners = { progress: [], done: [], error: [] };
    let settings = {
      adbPath: '',
      duration: 60,
      mode: 'max',
      targetBandwidth: 20,
      chunkSize: 8,
      autoRetry: true,
    };
    const devices = [
      { serial: 'RFCW10BXXXX', state: 'device', model: 'Pixel 8', transport: 'USB', android: '14' },
      { serial: '192.168.1.20:5555', state: 'device', model: 'Meta Quest 3', transport: '无线', android: '12' },
    ];
    let timer = null;

    function emit(ch, data) { listeners[ch].forEach((cb) => cb(data)); }

    return {
      async detectAdb() {
        return { found: true, version: '34.0.5', raw: 'Android Debug Bridge version 1.0.41', path: '/d/platform-tools/adb' };
      },
      async listDevices() { return devices; },
      async getDeviceProps(serial) {
        const d = devices.find((x) => x.serial === serial) || {};
        return { model: d.model || '未知设备', brand: '', android: d.android || '' };
      },
      async getSettings() { return { ...settings }; },
      async setSettings(patch) { settings = { ...settings, ...patch }; return { ...settings }; },
      async pickAdbFolder() { return '/d/platform-tools/adb.exe'; },
      async openAdbDownload() { return true; },
      openExternal(url) { window.open(url, '_blank'); return true; },
      onTestEvent(ch, cb) {
        listeners[ch].push(cb);
        return () => { listeners[ch] = listeners[ch].filter((x) => x !== cb); };
      },
      async startTest(opts) {
        return new Promise((resolve) => {
          const start = Date.now();
          const budget = opts.duration;
          let peak = 0;
          let lastBytes = 0;
          const targetAvg = opts.mode === 'fixed' ? opts.targetBandwidth : 28 + Math.random() * 14;
          const totalBytes = targetAvg * budget * 1024 * 1024;

          timer = setInterval(() => {
            const elapsed = (Date.now() - start) / 1000;
            if (elapsed >= budget) {
              clearInterval(timer);
              const avg = targetAvg * (0.94 + Math.random() * 0.1);
              emit('done', {
                bytes: totalBytes, seconds: budget, avgRate: avg * 1024 * 1024,
                peakRate: peak, pass: 1, aborted: false, target: opts.targetBandwidth,
              });
              resolve();
              return;
            }
            const cur = targetAvg * (0.8 + Math.random() * 0.4);
            if (cur > peak) peak = cur;
            const bytes = elapsed * targetAvg * 1024 * 1024;
            emit('progress', {
              current: cur * 1024 * 1024, bytes, elapsed, total: budget, pass: 1,
            });
          }, 500);
        });
      },
      stopTest() {
        if (timer) { clearInterval(timer); timer = null; }
        emit('done', { bytes: 0, seconds: 0, avgRate: 0, peakRate: 0, pass: 1, aborted: true, target: 0 });
      },
    };
  }

  const api = isElectron ? window.api : makeMock();

  // -------------------------------------------------------------------------
  // 全局状态
  // -------------------------------------------------------------------------
  let settings = { duration: 60, mode: 'max', targetBandwidth: 20, autoRetry: true, adbPath: '' };
  let devices = [];
  let selectedSerial = null;
  let running = false;
  let history = loadHistory();
  let lastResult = null;

  const HISTORY_KEY = 'adb-speedtest-history';

  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); }
    catch { return []; }
  }
  function saveHistory() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 50))); } catch {}
  }

  const MODE_LABEL = { max: '最大稳定速率', fixed: '固定带宽' };

  // -------------------------------------------------------------------------
  // 页面导航
  // -------------------------------------------------------------------------
  const PAGE_TITLES = {
    device: ['设备', '检测 ADB 与已连接的 Android 设备'],
    test: ['测速', '测量设备经 ADB/USB 链路的传输速度'],
    results: ['结果', '查看最近一次测试摘要与历史记录'],
    settings: ['设置', '配置 ADB 路径与测试默认参数'],
    about: ['关于', '关于本工具与使用的开源项目'],
  };

  function switchPage(name) {
    $$('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.page === name));
    $$('.page').forEach((p) => p.classList.toggle('is-active', p.id === `page-${name}`));
    $('.content').scrollTop = 0;
    if (name === 'device') refreshDevices();
    if (name === 'test') syncTestDevice();
    if (name === 'results') renderResults();
    if (name === 'settings') loadSettingsIntoForm();
  }

  $$('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });

  // -------------------------------------------------------------------------
  // 设备页
  // -------------------------------------------------------------------------
  async function refreshDevices() {
    const adbInfo = await api.detectAdb();
    renderAdbStatus(adbInfo);
    if (adbInfo.found) {
      try {
        devices = await api.listDevices();
      } catch {
        devices = [];
      }
    } else {
      devices = [];
    }
    renderDevices();
  }

  function renderAdbStatus(info) {
    const icon = $('#adb-icon');
    const title = $('#adb-title');
    const desc = $('#adb-desc');
    const badge = $('#adb-badge');
    const actions = $('#adb-actions');

    icon.className = 'adb-icon';
    if (info.found) {
      icon.classList.add('is-ok');
      title.textContent = 'ADB 已就绪';
      desc.textContent = `版本 ${info.version} · 位置：${info.path}`;
      badge.hidden = false;
      badge.textContent = '可用';
      badge.className = 'badge badge-ok';
      actions.hidden = true;
    } else {
      icon.classList.add('is-err');
      title.textContent = '未找到 ADB';
      desc.textContent = '请下载 Platform Tools 或手动选择 adb.exe 所在文件夹。';
      badge.hidden = false;
      badge.textContent = '不可用';
      badge.className = 'badge badge-err';
      actions.hidden = false;
    }
  }

  async function renderDevices() {
    const list = $('#device-list');
    const empty = $('#device-empty');
    const count = $('#device-count');

    const online = devices.filter((d) => d.state === 'device');
    count.textContent = `${online.length} 台在线 / ${devices.length} 台`;

    const nonEmpty = devices.filter((d) => d.state !== 'empty');
    if (nonEmpty.length === 0) {
      list.innerHTML = '';
      list.appendChild(empty);
      empty.style.display = '';
      return;
    }

    const items = [];
    for (const d of nonEmpty) {
      let props = { model: d.model, android: '' };
      if (isElectron) {
        try { props = await api.getDeviceProps(d.serial); } catch {}
      } else {
        props = await api.getDeviceProps(d.serial);
      }
      const el = document.createElement('div');
      el.className = 'device-item' + (d.serial === selectedSerial ? ' is-selected' : '');
      el.dataset.serial = d.serial;
      const stateChip = d.state === 'device'
        ? '<span class="chip">在线</span>'
        : `<span class="chip">${d.state}</span>`;
      el.innerHTML = `
        <div class="device-avatar"><svg class="icon"><use href="#i-device"/></svg></div>
        <div class="device-body">
          <div class="device-name">${escapeHtml(props.model)}</div>
          <div class="device-serial">${escapeHtml(d.serial)}</div>
          <div class="device-meta" style="margin-top:6px">
            <span class="chip transport"><svg class="icon" style="width:13px;height:13px"><use href="#i-cable"/></svg>${escapeHtml(d.transport)}</span>
            ${stateChip}
            ${props.android ? `<span class="chip">Android ${escapeHtml(props.android)}</span>` : ''}
          </div>
        </div>
        <div class="device-check"><svg class="icon"><use href="#i-check"/></svg></div>
      `;
      el.addEventListener('click', () => {
        if (d.state !== 'device') { snack('该设备当前不可用'); return; }
        selectedSerial = d.serial;
        renderDevices();
        syncTestDevice();
      });
      items.push(el);
    }
    list.innerHTML = '';
    items.forEach((it) => list.appendChild(it));
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  $('#btn-refresh-device').addEventListener('click', () => {
    refreshDevices();
    snack('已刷新设备列表');
  });
  $('#btn-pick-adb').addEventListener('click', async () => {
    const p = await api.pickAdbFolder();
    if (p) {
      settings.adbPath = p;
      await api.setSettings({ adbPath: p });
      refreshDevices();
      snack('已更新 ADB 路径');
    }
  });
  $('#btn-download-adb').addEventListener('click', () => api.openAdbDownload());

  // -------------------------------------------------------------------------
  // 测速页
  // -------------------------------------------------------------------------
  function syncTestDevice() {
    const d = devices.find((x) => x.serial === selectedSerial);
    const sel = $('#test-device-select');
    const name = $('#test-device-name');
    const sub = $('#test-device-sub');
    if (d) {
      name.textContent = d.model;
      sub.textContent = `${d.serial} · ${d.transport}`;
      sel.classList.remove('is-empty');
    } else {
      name.textContent = '未选择设备';
      sub.textContent = '请先在「设备」页选择设备';
      sel.classList.add('is-empty');
    }
    // 同步「开始测试」按钮的可用状态（选中设备后需重新启用）
    $('#btn-start').disabled = running ? false : !selectedSerial;
  }

  function wireSegmented(rootSel, onChange) {
    const root = $(rootSel);
    root.querySelectorAll('.seg').forEach((seg) => {
      seg.addEventListener('click', () => {
        root.querySelectorAll('.seg').forEach((s) => s.classList.remove('is-active'));
        seg.classList.add('is-active');
        if (onChange) onChange(seg.dataset.mode);
      });
    });
  }

  wireSegmented('#mode-seg', (mode) => {
    $('#field-bandwidth').hidden = mode !== 'fixed';
    $('#mode-hint').textContent = mode === 'max'
      ? '不限带宽，测量链路可达到的最大稳定速率；连接中断时自动降速重试。'
      : '以固定带宽节奏推送，校验链路能否在该速率下稳定运行。';
  });

  function currentTestMode() {
    return $('#mode-seg .seg.is-active').dataset.mode;
  }

  async function startTest() {
    if (!selectedSerial) {
      snack('请先在「设备」页选择一台在线设备');
      switchPage('device');
      return;
    }
    const mode = currentTestMode();
    const duration = clampInt($('#input-duration').value, 10, 600, settings.duration);
    const targetBandwidth = clampInt($('#input-bandwidth').value, 1, 1000, settings.targetBandwidth);

    const opts = {
      serial: selectedSerial,
      mode,
      duration,
      targetBandwidth,
      chunkSize: settings.chunkSize || 8,
      autoRetry: $('#input-retry').checked,
    };

    running = true;
    resetLive(mode, targetBandwidth);
    setRunningUI(true);
    setLiveBadge('running', '测试中');

    const offProgress = api.onTestEvent('progress', onProgress);
    let finished = false;
    const offDone = api.onTestEvent('done', (r) => {
      if (finished) return;
      finished = true;
      onDone(r, mode, opts);
    });
    const offError = api.onTestEvent('error', (msg) => {
      if (finished) return;
      finished = true;
      onError(msg);
    });

    try {
      const result = await api.startTest(opts);
      // 部分环境（如模拟模式）已通过事件推送结果；此处兜底，并避免重复处理
      if (result && !finished) {
        finished = true;
        onDone(result, mode, opts);
      }
    } catch (e) {
      if (!finished) {
        finished = true;
        onError(e && e.message ? e.message : String(e));
      }
    }

    offProgress(); offDone(); offError();
  }

  function stopTest() {
    api.stopTest();
  }

  function resetLive(mode, target) {
    $('#rate-current').textContent = '0.0';
    $('#rate-avg').innerHTML = '— <span class="metric-unit">MB/s</span>';
    $('#rate-peak').innerHTML = '— <span class="metric-unit">MB/s</span>';
    $('#data-bytes').textContent = '0 B';
    $('#data-elapsed').textContent = '00:00';
    $('#progress-fill').style.width = '0%';
    $('#progress-label').textContent = mode === 'max' ? '测量最大稳定速率…' : `校验 ${target} MB/s 目标带宽…`;
    $('#progress-pct').textContent = '0%';
  }

  function onProgress(p) {
    $('#rate-current').textContent = fmtRate(p.current);
    $('#rate-avg').innerHTML = `${fmtRate(p.bytes / Math.max(p.elapsed, 0.001) / 1e6)} <span class="metric-unit">MB/s</span>`;
    $('#data-bytes').textContent = fmtBytes(p.bytes);
    $('#data-elapsed').textContent = fmtClock(p.elapsed);
    const pct = p.total ? Math.min(100, (p.elapsed / p.total) * 100) : 0;
    $('#progress-fill').style.width = `${pct}%`;
    $('#progress-pct').textContent = `${Math.floor(pct)}%`;
    $('#progress-label').textContent = `第 ${p.pass || 1} 轮 · 剩余约 ${fmtClock(Math.max(0, p.total - p.elapsed))}`;
  }

  function onDone(r, mode, opts) {
    running = false;
    setRunningUI(false);
    const record = {
      id: Date.now(),
      ts: Date.now(),
      mode,
      modeLabel: MODE_LABEL[mode] || mode,
      avgRate: r.avgRate,
      peakRate: r.peakRate,
      bytes: r.bytes,
      seconds: r.seconds,
      target: mode === 'fixed' ? (r.target || opts.targetBandwidth) : null,
      aborted: !!r.aborted,
      serial: selectedSerial,
      model: (devices.find((d) => d.serial === selectedSerial) || {}).model || '未知设备',
    };
    lastResult = record;
    history.unshift(record);
    history = history.slice(0, 50);
    saveHistory();

    setLiveBadge(record.aborted ? 'warn' : 'ok', record.aborted ? '已取消' : '完成');
    $('#rate-avg').innerHTML = `${fmtRate(r.avgRate)} <span class="metric-unit">MB/s</span>`;
    $('#rate-peak').innerHTML = `${fmtRate(r.peakRate)} <span class="metric-unit">MB/s</span>`;
    $('#progress-fill').style.width = '100%';
    $('#progress-pct').textContent = '100%';
    $('#progress-label').textContent = record.aborted ? '测试已取消' : '测试完成';
    snack(record.aborted ? '测试已取消' : '测试完成，结果已保存');
  }

  function onError(msg) {
    running = false;
    setRunningUI(false);
    setLiveBadge('err', '出错');
    $('#progress-label').textContent = '测试失败';
    snack(`测试失败：${msg}`);
  }

  function setRunningUI(on) {
    $('#btn-start').disabled = on ? false : !selectedSerial;
    $('#btn-start').innerHTML = on
      ? '<svg class="icon"><use href="#i-stop"/></svg><span>停止测试</span>'
      : '<svg class="icon"><use href="#i-play"/></svg><span id="btn-start-text">开始测试</span>';
    if (on) $('#btn-start').classList.add('is-danger');
    else $('#btn-start').classList.remove('is-danger');
  }

  function setLiveBadge(kind, text) {
    const b = $('#live-badge');
    const map = { ok: 'badge-ok', err: 'badge-err', warn: 'badge-warn', running: 'badge-running', idle: 'badge-idle' };
    b.className = `badge ${map[kind] || 'badge-idle'}`;
    b.textContent = text;
  }

  function clampInt(v, min, max, def) {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  }

  $('#btn-start').addEventListener('click', () => {
    if (running) stopTest();
    else startTest();
  });

  // -------------------------------------------------------------------------
  // 结果页
  // -------------------------------------------------------------------------
  function renderResults() {
    const r = lastResult || history[0];
    if (!r) {
      $('#sum-mode').textContent = '—';
      $('#sum-time').textContent = '尚无记录';
      $('#sum-avg').innerHTML = '— <span class="summary-unit">MB/s</span>';
      $('#sum-peak').innerHTML = '— <span class="summary-unit">MB/s</span>';
      $('#sum-bytes').textContent = '—';
    } else {
      $('#sum-mode').textContent = r.modeLabel;
      $('#sum-time').textContent = `${fmtTime(r.ts)} · ${r.model}`;
      $('#sum-avg').innerHTML = `${fmtRate(r.avgRate)} <span class="summary-unit">MB/s</span>`;
      $('#sum-peak').innerHTML = `${fmtRate(r.peakRate)} <span class="summary-unit">MB/s</span>`;
      $('#sum-bytes').textContent = fmtBytes(r.bytes);
    }

    $('#btn-clear-history').hidden = history.length === 0;

    const list = $('#history-list');
    if (history.length === 0) {
      list.innerHTML = '';
      list.appendChild($('#history-empty'));
      return;
    }
    const frag = document.createDocumentFragment();
    history.forEach((h) => {
      const el = document.createElement('div');
      el.className = 'history-item';
      el.innerHTML = `
        <div class="history-icon ${h.aborted ? '' : 'is-ok'}">
          <svg class="icon"><use href="${h.aborted ? '#i-warn' : '#i-check'}"/></svg>
        </div>
        <div class="history-body">
          <div class="history-title">${escapeHtml(h.modeLabel)}${h.target ? ` · 目标 ${h.target} MB/s` : ''}</div>
          <div class="history-sub">${escapeHtml(h.model)} · ${fmtTime(h.ts)} · ${fmtBytes(h.bytes)} · ${fmtDuration(h.seconds)}</div>
        </div>
        <div class="history-stat">
          <div class="history-rate">${fmtRate(h.avgRate)}</div>
          <div class="history-rate-label">平均 MB/s</div>
        </div>
      `;
      frag.appendChild(el);
    });
    list.innerHTML = '';
    list.appendChild(frag);
  }

  $('#btn-clear-history').addEventListener('click', () => {
    history = [];
    saveHistory();
    lastResult = null;
    renderResults();
    snack('已清空历史记录');
  });

  // -------------------------------------------------------------------------
  // 设置页
  // -------------------------------------------------------------------------
  function loadSettingsIntoForm() {
    $('#settings-duration').value = settings.duration;
    $('#settings-bandwidth').value = settings.targetBandwidth;
    $('#settings-retry').checked = settings.autoRetry;
    $('#settings-adb-path').textContent = settings.adbPath || '使用 PATH 环境变量中的 adb';
    setSegActive('#settings-mode-seg', settings.mode);
  }

  function setSegActive(rootSel, mode) {
    $(rootSel).querySelectorAll('.seg').forEach((s) => {
      s.classList.toggle('is-active', s.dataset.mode === mode);
    });
  }

  wireSegmented('#settings-mode-seg', (mode) => {
    settings.mode = mode;
  });

  $('#btn-settings-pick').addEventListener('click', async () => {
    const p = await api.pickAdbFolder();
    if (p) {
      settings.adbPath = p;
      $('#settings-adb-path').textContent = p;
      $('#settings-save-hint').textContent = '有未保存的更改';
      snack('已选择 ADB 路径');
    }
  });
  $('#btn-settings-download').addEventListener('click', () => api.openAdbDownload());

  $('#btn-save-settings').addEventListener('click', async () => {
    settings.duration = clampInt($('#settings-duration').value, 10, 600, 60);
    settings.targetBandwidth = clampInt($('#settings-bandwidth').value, 1, 1000, 20);
    settings.autoRetry = $('#settings-retry').checked;
    settings.mode = $('#settings-mode-seg .seg.is-active').dataset.mode;
    await api.setSettings(settings);
    $('#settings-save-hint').textContent = '已保存';
    snack('设置已保存');
  });

  // -------------------------------------------------------------------------
  // 关于页
  // -------------------------------------------------------------------------
  const CREDITS = [
    {
      name: 'ADB-USB-Speed-Test',
      desc: '功能定位与交互流程参考。一款用于测量 Android 设备与 VR 头显 ADB/USB 传输性能的原生工具，本软件的核心测试模式（最大稳定速率、固定带宽、自动降速重试）借鉴其设计。',
      url: 'https://github.com/urscaviezel/ADB-USB-Speed-Test/releases',
      icon: 'i-github', github: true,
    },
    {
      name: 'Android SDK Platform Tools',
      desc: '提供 adb 命令行工具，用于检测设备与执行文件推送，是速度测试的底层基础。',
      url: 'https://developer.android.com/tools/releases/platform-tools',
      icon: 'i-cable', github: false,
    },
    {
      name: 'Electron',
      desc: '跨平台桌面应用框架，用于构建本软件的原生窗口与进程间通信。',
      url: 'https://www.electronjs.org/',
      icon: 'i-link', github: false,
    },
    {
      name: 'Material Design 3',
      desc: '界面设计规范，本软件的色彩角色、形状、排版与组件状态均遵循 M3（Material You）原则。',
      url: 'https://m3.material.io/',
      icon: 'i-info', github: false,
    },
    {
      name: 'Material Symbols',
      desc: '界面图标来源，采用 Rounded 风格的矢量图标。',
      url: 'https://fonts.google.com/icons',
      icon: 'i-info', github: false,
    },
    {
      name: 'Impeccable',
      desc: '前端设计工具集，用于指导高品质、有审美观点的界面实现，避免泛化的 AI 风格。',
      url: 'https://github.com/pbakaus/impeccable',
      icon: 'i-github', github: true,
    },
  ];

  function renderCredits() {
    const list = $('#credit-list');
    const frag = document.createDocumentFragment();
    CREDITS.forEach((c) => {
      const el = document.createElement('div');
      el.className = 'credit-item';
      el.innerHTML = `
        <div class="credit-icon ${c.github ? 'is-github' : ''}">
          <svg class="icon"><use href="#${c.icon}"/></svg>
        </div>
        <div class="credit-body">
          <div class="credit-name">${escapeHtml(c.name)}</div>
          <div class="credit-desc">${escapeHtml(c.desc)}</div>
          <a class="credit-link" href="${c.url}" target="_blank" rel="noopener noreferrer" data-url="${c.url}">
            打开项目<svg class="icon"><use href="#i-link"/></svg>
          </a>
        </div>
      `;
      el.querySelector('.credit-link').addEventListener('click', (e) => {
        e.preventDefault();
        api.openExternal(c.url);
      });
      frag.appendChild(el);
    });
    list.innerHTML = '';
    list.appendChild(frag);
  }

  // -------------------------------------------------------------------------
  // 初始化
  // -------------------------------------------------------------------------
  async function init() {
    settings = await api.getSettings();
    renderCredits();
    syncTestDevice();
    $('#input-duration').value = settings.duration;
    $('#input-bandwidth').value = settings.targetBandwidth;
    $('#input-retry').checked = settings.autoRetry;
    setSegActive('#mode-seg', settings.mode);
    $('#field-bandwidth').hidden = settings.mode !== 'fixed';
    await refreshDevices();
    setRunningUI(false);
  }

  init();
})();
