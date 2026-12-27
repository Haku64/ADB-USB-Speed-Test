/**
 * ADB USB 测速工具 — Electron 主进程
 * 负责：窗口管理、ADB 调用、测速引擎、设置持久化，并通过 IPC 与渲染层通信。
 */

const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

// ---------------------------------------------------------------------------
// 设置持久化
// ---------------------------------------------------------------------------
const userDataDir = () => app.getPath('userData');
const settingsFile = () => path.join(userDataDir(), 'settings.json');

const DEFAULT_SETTINGS = {
  adbPath: '',              // 留空则使用 PATH 中的 adb
  duration: 60,             // 默认测试时长（秒）
  mode: 'max',              // 'max' = 最大稳定速率 | 'fixed' = 固定带宽
  targetBandwidth: 20,      // 固定带宽目标（MB/s）
  chunkSize: 8,             // 固定带宽模式分块大小（MB）
  autoRetry: true,          // 连接丢失时自动降速重试
};

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsFile(), 'utf8');
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings) {
  try {
    fs.mkdirSync(userDataDir(), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

// ---------------------------------------------------------------------------
// ADB 基础调用
// ---------------------------------------------------------------------------
let currentSettings = loadSettings();

function getAdb() {
  if (currentSettings.adbPath && currentSettings.adbPath.trim()) {
    return currentSettings.adbPath.trim();
  }
  return 'adb';
}

function runAdb(args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(getAdb(), args, { timeout: 15000, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || stdout || err.message || '').trim()));
      } else {
        resolve((stdout || '').trim());
      }
    });
  });
}

async function detectAdb() {
  try {
    const ver = await runAdb(['version']);
    const firstLine = ver.split('\n')[0] || '';
    const m = firstLine.match(/version\s+([\d.]+)/i);
    return {
      found: true,
      version: m ? m[1] : firstLine,
      raw: firstLine,
      path: getAdb() === 'adb' ? 'PATH 环境变量' : getAdb(),
    };
  } catch (e) {
    return { found: false, version: '', raw: e.message, path: getAdb() === 'adb' ? 'PATH 环境变量' : getAdb() };
  }
}

async function listDevices() {
  const out = await runAdb(['devices', '-l']);
  const lines = out.split('\n').slice(1); // 去掉 "List of devices attached"
  const devices = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const state = parts[1];
    const info = {};
    for (let i = 2; i < parts.length; i++) {
      const kv = parts[i].split(':');
      if (kv.length === 2) info[kv[0]] = kv[1];
    }
    const model = info.model ? info.model.replace(/_/g, ' ') : '未知设备';
    // 无线连接判定：
    //   1. adb connect 的序列号形如 IP:PORT（含冒号）
    //   2. 无线调试（mDNS/TLS）的序列号形如 adb-<serial>-<guid>._adb-tls-connect._tcp，
    //      以及旧式 mDNS 服务名，均以 ._tcp 结尾
    const isWireless = serial.includes(':') || /\._tcp$/i.test(serial);
    const transport = isWireless ? '无线' : 'USB';
    devices.push({ serial, state, model, transport, info });
  }
  return devices;
}

async function getDeviceProperties(serial) {
  try {
    const model = await runAdb(['-s', serial, 'shell', 'getprop', 'ro.product.model']);
    const brand = await runAdb(['-s', serial, 'shell', 'getprop', 'ro.product.brand']);
    const android = await runAdb(['-s', serial, 'shell', 'getprop', 'ro.build.version.release']);
    return {
      model: model || '未知设备',
      brand: brand || '',
      android: android || '',
    };
  } catch {
    return { model: '未知设备', brand: '', android: '' };
  }
}

// ---------------------------------------------------------------------------
// 测速引擎
// ---------------------------------------------------------------------------
const tmpRemote = '/data/local/tmp/adb_speedtest.bin';

function createSparseFile(sizeBytes) {
  const p = path.join(os.tmpdir(), `adb-speedtest-${Date.now()}.bin`);
  const fd = fs.openSync(p, 'w');
  fs.ftruncateSync(fd, sizeBytes);
  fs.closeSync(fd);
  return p;
}

function cleanupRemote(serial) {
  runAdb(['-s', serial, 'shell', 'rm', '-f', tmpRemote]).catch(() => {});
}

// 单次推送，返回耗时与字节数（据此计算该次推送的速率）
function pushFile(serial, srcPath, signal) {
  return new Promise((resolve, reject) => {
    const total = fs.statSync(srcPath).size;
    const start = Date.now();

    const child = spawn(getAdb(), ['-s', serial, 'push', srcPath, tmpRemote], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (signal) {
      signal.onStop = () => {
        try { child.kill(); } catch {}
      };
    }

    child.on('error', (e) => reject(e));

    child.on('close', (code) => {
      const seconds = (Date.now() - start) / 1000;
      if (code === 0) {
        resolve({ bytes: total, seconds, aborted: false });
      } else if (signal && signal.stopped) {
        resolve({ bytes: 0, seconds, aborted: true });
      } else {
        reject(new Error(`adb push 失败（退出码 ${code}）`));
      }
    });
  });
}

let activeTest = null; // { signal: { stopped, onStop } }

async function runMaxStableTest(serial, opts, emit, signal) {
  const budget = opts.duration;
  let chunkBytes = 64 * 1024 * 1024; // 起始 64 MB，按速率自适应
  let file = createSparseFile(chunkBytes);
  let totalBytes = 0;
  const start = Date.now();
  let pass = 0;
  let peakRate = 0; // bytes/s

  try {
    while ((Date.now() - start) / 1000 < budget && !signal.stopped) {
      pass += 1;
      const res = await pushFile(serial, file, signal);
      if (res.aborted) break;
      totalBytes += res.bytes;
      const rate = res.seconds > 0 ? res.bytes / res.seconds : 0; // bytes/s
      if (rate > peakRate) peakRate = rate;
      emit('progress', {
        current: rate,
        bytes: totalBytes,
        elapsed: (Date.now() - start) / 1000,
        total: budget,
        pass,
      });

      // 自适应分块：让每次推送约 0.5~2 秒，兼顾实时性与准确度
      if (res.seconds < 0.5 && chunkBytes < 512 * 1024 * 1024) {
        chunkBytes *= 2;
        fs.unlink(file, () => {});
        file = createSparseFile(chunkBytes);
      } else if (res.seconds > 2 && chunkBytes > 8 * 1024 * 1024) {
        chunkBytes = Math.max(8 * 1024 * 1024, Math.floor(chunkBytes / 2));
        fs.unlink(file, () => {});
        file = createSparseFile(chunkBytes);
      }
    }
  } finally {
    fs.unlink(file, () => {});
    cleanupRemote(serial);
  }

  const seconds = (Date.now() - start) / 1000;
  const avgRate = seconds > 0 ? totalBytes / seconds : 0;
  return { bytes: totalBytes, seconds, avgRate, peakRate, pass, aborted: signal.stopped };
}

async function runFixedBandwidthTest(serial, opts, emit, signal) {
  const budget = opts.duration;
  const targetBps = opts.targetBandwidth * 1024 * 1024; // 目标 bytes/s
  // 分块大小按「目标速率 × 1 秒」自适应（夹在 2MB~512MB），避免小块固定开销导致速率上不去
  const chunkBytes = Math.max(2 * 1024 * 1024, Math.min(512 * 1024 * 1024, Math.round(targetBps)));
  const file = createSparseFile(chunkBytes);
  let totalBytes = 0;
  const start = Date.now();
  let peakRate = 0; // 有效速率峰值（bytes/s）
  let chunkIndex = 0;

  try {
    while ((Date.now() - start) / 1000 < budget && !signal.stopped) {
      const res = await pushFile(serial, file, signal);
      if (res.aborted) break;

      // 目标节奏：补齐本次块的理论耗时（等待时间）
      const theoretical = res.bytes / targetBps;
      const wait = Math.max(0, theoretical - res.seconds);
      if (wait > 0) {
        await new Promise((r) => {
          const t = setTimeout(r, wait * 1000);
          signal.onStop = () => { clearTimeout(t); r(); };
        });
      }

      totalBytes += res.bytes;
      chunkIndex += 1;

      // 有效速率 = 字节 ÷（推送 + 等待）≈ 目标（若链路能跟上）
      const cycleSeconds = res.seconds + wait;
      const effectiveRate = cycleSeconds > 0 ? res.bytes / cycleSeconds : 0;
      if (effectiveRate > peakRate) peakRate = effectiveRate;

      emit('progress', {
        current: effectiveRate,
        bytes: totalBytes,
        elapsed: (Date.now() - start) / 1000,
        total: budget,
        pass: chunkIndex,
      });
    }
  } finally {
    fs.unlink(file, () => {});
    cleanupRemote(serial);
  }

  const seconds = (Date.now() - start) / 1000;
  const avgRate = seconds > 0 ? totalBytes / seconds : 0;
  return { bytes: totalBytes, seconds, avgRate, peakRate, pass: chunkIndex, aborted: signal.stopped, target: opts.targetBandwidth };
}

// ---------------------------------------------------------------------------
// TCP 隧道测速（adb reverse + 主机监听 + 设备端 nc 主动连入）
// 走网络栈，口径与原项目一致，状态栏流量监控可实时显示。
// 关键设计（对齐原项目 ADB-USB-Speed-Test）：主机先监听，设备端 toybox nc
// 作为客户端经 adb reverse 连回主机，主机 accept 后再发送——避免「谁先就绪」竞态。
// ---------------------------------------------------------------------------
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function hostSend(socket, opts, emit, signal) {
  return new Promise((resolve, reject) => {
    const budget = opts.duration;
    const targetBps = opts.mode === 'fixed' ? opts.targetBandwidth * 1024 * 1024 : null;
    const CHUNK = 1024 * 1024; // 1 MB，与原项目一致
    const chunk = Buffer.alloc(CHUNK, 0x5a);
    let sent = 0;
    let peakRate = 0;
    const start = Date.now();
    let lastBytes = 0;
    let lastTime = start;
    let finished = false;

    socket.setNoDelay(true);
    signal.onStop = () => { try { socket.destroy(); } catch {} };

    socket.on('error', (e) => { if (!finished) { finished = true; reject(e); } });
    socket.on('close', () => { if (!finished) { finished = true; finish(); } });

    function finish() {
      const seconds = (Date.now() - start) / 1000;
      const avgRate = seconds > 0 ? sent / seconds : 0;
      resolve({ bytes: sent, seconds, avgRate, peakRate, pass: 1, aborted: !!signal.stopped, target: opts.targetBandwidth });
    }

    function sample() {
      const now = Date.now();
      if (now - lastTime >= 250) {
        const dt = (now - lastTime) / 1000;
        const rate = dt > 0 ? (sent - lastBytes) / dt : 0;
        if (rate > peakRate) peakRate = rate;
        emit('progress', { current: rate, bytes: sent, elapsed: (now - start) / 1000, total: budget, pass: 1 });
        lastBytes = sent;
        lastTime = now;
      }
    }

    function loop() {
      const elapsed = (Date.now() - start) / 1000;
      if (elapsed >= budget || signal.stopped) { socket.end(); return; }

      if (targetBps) {
        // 固定带宽：限速发送
        const targetBytes = targetBps * elapsed;
        if (sent >= targetBytes) { setTimeout(loop, 15); return; }
        const n = Math.min(CHUNK, Math.ceil(targetBytes - sent));
        sent += n;
        socket.write(chunk.subarray(0, n));
        sample();
        setImmediate(loop);
      } else {
        // 最大速率：全速发送
        if (socket.write(chunk)) {
          sent += CHUNK;
          sample();
          setImmediate(loop);
        } else {
          sent += CHUNK;
          sample();
          socket.once('drain', loop);
        }
      }
    }

    // socket 已由调用方 accept 就绪，直接开始发送
    loop();
  });
}

// 等待设备端 nc 经 adb reverse 连入主机监听端口
function acceptConnection(server, signal, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (socket, timedOut) => {
      if (settled) return;
      settled = true;
      resolve({ socket, timedOut: !!timedOut });
    };
    const timer = setTimeout(() => finish(null, true), timeoutMs);
    signal.onStop = () => { clearTimeout(timer); finish(null, false); };
    server.once('connection', (s) => { clearTimeout(timer); finish(s, false); });
    server.once('error', () => { clearTimeout(timer); finish(null, false); });
  });
}

async function runTcpTunnelTest(serial, opts, emit, signal) {
  const port = await getFreePort();

  // 1. adb reverse：设备端 127.0.0.1:port → 主机 127.0.0.1:port
  try { await runAdb(['-s', serial, 'reverse', '--remove', `tcp:${port}`]); } catch {}
  await runAdb(['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]);

  // 2. 主机先监听（保证设备连入时已就绪）
  const server = net.createServer();
  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, '127.0.0.1', res);
  });

  // 3. 设备端 nc 作为客户端主动连入（经 reverse 回到主机监听端口）
  //    注意：stdin 必须保持打开（用 'pipe' 而非 'ignore'），否则设备端 nc 的
  //    stdin 立即 EOF，toybox nc 一连上就退出，导致「点一下就结束、0 字节」。
  const nc = spawn(getAdb(), ['-s', serial, 'shell', `toybox nc 127.0.0.1 ${port} > /dev/null`], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });

  let socket = null;
  try {
    const accepted = await acceptConnection(server, signal, 12000);
    if (!accepted.socket) {
      if (signal.stopped) {
        return { bytes: 0, seconds: 0, avgRate: 0, peakRate: 0, pass: 0, aborted: true, target: opts.targetBandwidth };
      }
      throw new Error(accepted.timedOut ? '设备端未建立连接（超时）' : '设备端连接失败');
    }
    socket = accepted.socket;
    return await hostSend(socket, opts, emit, signal);
  } finally {
    try { if (socket) socket.destroy(); } catch {}
    try { nc.kill(); } catch {}
    try { server.close(); } catch {}
    runAdb(['-s', serial, 'reverse', '--remove', `tcp:${port}`]).catch(() => {});
  }
}

async function startTest(opts, emit) {
  if (activeTest) {
    throw new Error('已有测试正在进行中');
  }
  const serial = opts.serial;
  activeTest = { signal: { stopped: false, onStop: null } };

  try {
    let result;
    if (opts.method === 'tcp') {
      result = await runTcpTunnelTest(serial, opts, emit, activeTest.signal);
    } else if (opts.mode === 'fixed') {
      result = await runFixedBandwidthTest(serial, opts, emit, activeTest.signal);
    } else {
      result = await runMaxStableTest(serial, opts, emit, activeTest.signal);
    }
    emit('done', result);
    return result;
  } catch (e) {
    emit('error', e.message || String(e));
    throw e;
  } finally {
    activeTest = null;
  }
}

function stopTest() {
  if (activeTest && activeTest.signal) {
    activeTest.signal.stopped = true;
    if (activeTest.signal.onStop) activeTest.signal.onStop();
  }
}

// ---------------------------------------------------------------------------
// 窗口
// ---------------------------------------------------------------------------
function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    title: 'ADB USB 测速工具',
    backgroundColor: '#FBF7F2',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  return win;
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function registerIpc() {
  ipcMain.handle('adb:detect', () => detectAdb());
  ipcMain.handle('adb:devices', () => listDevices());
  ipcMain.handle('adb:device-props', (e, serial) => getDeviceProperties(serial));
  ipcMain.handle('adb:version', () => detectAdb());

  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:set', (e, patch) => {
    currentSettings = { ...loadSettings(), ...patch };
    saveSettings(currentSettings);
    return currentSettings;
  });
  ipcMain.handle('settings:pick-adb', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择 adb.exe 所在文件夹',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    const dir = res.filePaths[0];
    const candidate = path.join(dir, process.platform === 'win32' ? 'adb.exe' : 'adb');
    return fs.existsSync(candidate) ? candidate : dir;
  });

  ipcMain.handle('test:start', (e, opts) => {
    return new Promise((resolve, reject) => {
      const emit = (channel, data) => {
        if (!e.sender.isDestroyed()) e.sender.send(`test:${channel}`, data);
      };
      startTest(opts, emit).then(resolve).catch(reject);
    });
  });
  ipcMain.handle('test:stop', () => { stopTest(); return true; });

  ipcMain.handle('shell:open', (e, url) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return true;
  });

  ipcMain.handle('settings:open-adb-download', () => {
    shell.openExternal('https://developer.android.com/tools/releases/platform-tools');
    return true;
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
