const { app, BrowserWindow, session, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const CLOUD_URL = 'https://dr-hatem.com/';
let mainWin = null;
let currentMode = 'online';
let lastOfflineDetected = false;
let reconnectWatcher = null;

function getLiveCloudCacheDir() {
  const dir = path.join(app.getPath('userData'), 'live_cloud_cache');
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch (e) {}
  return dir;
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js') return 'application/javascript; charset=utf-8';
  if (ext === '.json') return 'application/manifest+json; charset=utf-8';
  if (ext === '.png') return 'image/png';
  if (ext === '.ico') return 'image/x-icon';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.css') return 'text/css; charset=utf-8';
  return 'application/octet-stream';
}

function getRelativeCachePath(pathname) {
  if (!pathname || pathname === '/' || pathname === '/index.html') return 'index.html';
  if (pathname === '/manifest.json') return 'manifest.json';
  if (pathname === '/sw.js') return 'sw.js';
  if (pathname.startsWith('/assets/') && !pathname.includes('..')) {
    return pathname.replace(/^\//, '');
  }
  return null;
}

function resolveOfflineFile(pathname) {
  const rel = getRelativeCachePath(pathname);
  if (!rel) return null;
  const liveFile = path.join(getLiveCloudCacheDir(), rel);
  if (fs.existsSync(liveFile)) {
    try {
      const st = fs.statSync(liveFile);
      if (st.isFile() && st.size > 20) return liveFile;
    } catch (e) {}
  }
  const bundledFile = path.join(__dirname, rel);
  if (fs.existsSync(bundledFile)) return bundledFile;
  return null;
}

function saveLiveMirrorFile(pathname, buf) {
  try {
    const rel = getRelativeCachePath(pathname);
    if (!rel || !buf || !buf.length) return;
    if (rel === 'index.html') {
      if (buf.length < 50000) return;
      const head = buf.slice(0, 512).toString('utf8').toLowerCase();
      if (!head.includes('<!doctype') && !head.includes('<html')) return;
    }
    const target = path.join(getLiveCloudCacheDir(), rel);
    const parent = path.dirname(target);
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
  } catch (e) {}
}

function installSameOriginOfflineProtocol() {
  try {
    const cloudOrigin = new URL(CLOUD_URL).origin;
    const cloudScheme = new URL(CLOUD_URL).protocol.replace(':', '');
    session.defaultSession.protocol.handle(cloudScheme, async (request) => {
      const reqUrl = request.url || '';
      const isCloudStaticGet =
        request.method === 'GET' &&
        reqUrl.startsWith(cloudOrigin) &&
        !reqUrl.includes('/api/') &&
        !reqUrl.includes('.php');

      if (isCloudStaticGet) {
        const u = new URL(reqUrl);
        const rel = getRelativeCachePath(u.pathname);
        const isCoreDoc = rel === 'index.html' || rel === 'sw.js' || rel === 'manifest.json';
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 6500);
          const fetchOpts = {
            bypassCustomProtocolHandlers: true,
            signal: ctrl.signal
          };
          if (isCoreDoc) fetchOpts.cache = 'no-store';
          const resp = await session.defaultSession.fetch(request, fetchOpts);
          clearTimeout(timer);
          if (resp && resp.ok) {
            if (lastOfflineDetected) {
              lastOfflineDetected = false;
              triggerRendererReconnectSync();
            }
            if (rel) {
              const arrBuf = await resp.arrayBuffer();
              const buf = Buffer.from(arrBuf);
              saveLiveMirrorFile(u.pathname, buf);
              const outHeaders = new Headers(resp.headers);
              if (isCoreDoc) outHeaders.set('Cache-Control', 'no-store');
              return new Response(buf, { status: resp.status, headers: outHeaders });
            }
            return resp;
          }
          throw new Error('HTTP ' + (resp ? resp.status : 'ERR'));
        } catch (err) {
          const localFile = resolveOfflineFile(u.pathname);
          if (localFile && fs.existsSync(localFile)) {
            lastOfflineDetected = true;
            return new Response(fs.readFileSync(localFile), {
              status: 200,
              headers: {
                'Content-Type': getMimeType(localFile),
                'Cache-Control': 'no-store',
                'X-HussamSoft-Offline-Bundle': '1'
              }
            });
          }
          throw err;
        }
      }

      return session.defaultSession.fetch(request, { bypassCustomProtocolHandlers: true });
    });
  } catch (e) {}
}

function triggerRendererReconnectSync() {
  try {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.executeJavaScript(
        "if(typeof window.v163OnNativeNetworkRestored==='function'){window.v163OnNativeNetworkRestored();}"
      ).catch(() => {});
    }
  } catch (e) {}
}

async function applyCloudLiveUpdateNow(win) {
  try {
    await session.defaultSession.clearCache();
  } catch (e) {}
  try {
    const targetWin = win || mainWin;
    if (targetWin && !targetWin.isDestroyed()) {
      const base = CLOUD_URL.endsWith('/') ? CLOUD_URL : (CLOUD_URL + '/');
      targetWin.loadURL(base + '?_ota=' + Date.now()).catch(() => {});
    }
  } catch (e) {}
}

function startDesktopReconnectWatcher() {
  if (reconnectWatcher) clearInterval(reconnectWatcher);
  reconnectWatcher = setInterval(async () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    try {
      const pingUrl = CLOUD_URL.replace(/\/+$/, '') + '/api/sync.php?action=auth_status&_ping=' + Date.now();
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const r = await session.defaultSession.fetch(pingUrl, {
        bypassCustomProtocolHandlers: true,
        cache: 'no-store',
        signal: ctrl.signal
      });
      clearTimeout(t);
      if (r && r.ok) {
        if (lastOfflineDetected) {
          lastOfflineDetected = false;
          triggerRendererReconnectSync();
        }
      }
    } catch (e) {
      lastOfflineDetected = true;
    }
  }, 10000);
}

function loadOnlineOrOffline(win, forceOffline) {
  if (forceOffline) {
    currentMode = 'offline';
    const liveIdx = resolveOfflineFile('/index.html');
    win.loadFile(liveIdx || path.join(__dirname, 'index.html'));
    return;
  }
  currentMode = 'online';
  win.loadURL(CLOUD_URL).catch(() => {});
}

function openNativePrintWindow(htmlContent, autoPrint) {
  const printWin = new BrowserWindow({
    width: 980,
    height: 780,
    show: !autoPrint,
    title: 'معاينة وطباعة التقرير الرسمي — شعبة الخدمات الطبية',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  if (!autoPrint) {
    const pMenu = Menu.buildFromTemplate([
      {
        label: '🖨️ طباعة الآن (Ctrl+P)',
        accelerator: 'CmdOrCtrl+P',
        click: () => printWin.webContents.print({ silent: false, printBackground: true })
      },
      {
        label: '✖ إغلاق المعاينة',
        click: () => printWin.close()
      }
    ]);
    printWin.setMenu(pMenu);
  } else {
    printWin.setMenu(null);
  }

  const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent);
  printWin.loadURL(dataUrl);

  printWin.webContents.once('did-finish-load', () => {
    if (autoPrint) {
      setTimeout(() => {
        printWin.webContents.print({ silent: false, printBackground: true }, () => {
          try { printWin.close(); } catch (e) {}
        });
      }, 220);
    }
  });
}

ipcMain.on('hs-print-html', (event, payload) => {
  if (payload && payload.html) {
    openNativePrintWindow(payload.html, !!payload.autoPrint);
  }
});

ipcMain.on('hs-apply-cloud-update', () => {
  applyCloudLiveUpdateNow(mainWin);
});

function buildAppMenu(win) {
  const template = [
    {
      label: 'النظام والاتصال',
      submenu: [
        { label: '☁️ الوضع السحابي الدائم (تحديث تلقائي + عمل بدون نت)', click: () => loadOnlineOrOffline(win, false) },
        { label: '✨ سحب أحدث تعديل من السحابة الآن (OTA)', click: () => applyCloudLiveUpdateNow(win) },
        { label: '📤 فحص الاتصال ورفع الأعمال المعلّقة الآن', click: () => triggerRendererReconnectSync() },
        { type: 'separator' },
        { label: '🔄 تحديث الشاشة (Ctrl+R)', accelerator: 'CmdOrCtrl+R', click: () => win.webContents.reloadIgnoringCache() },
        { label: '🖨️ طباعة مباشرة (Ctrl+P)', accelerator: 'CmdOrCtrl+P', click: () => win.webContents.print({ silent: false, printBackground: true }) },
        { type: 'separator' },
        { label: '✖ خروج', accelerator: 'Alt+F4', click: () => app.quit() }
      ]
    },
    {
      label: 'عرض',
      submenu: [
        { role: 'zoomIn', label: 'تكبير' },
        { role: 'zoomOut', label: 'تصغير' },
        { role: 'resetZoom', label: 'الحجم الافتراضي' },
        { role: 'togglefullscreen', label: 'ملء الشاشة (F11)' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isAllowedUrl(urlStr) {
  try {
    if (urlStr.startsWith('file://') || urlStr.startsWith('blob:') || urlStr.startsWith('data:') || urlStr === 'about:blank') return true;
    const u = new URL(urlStr);
    const cloudHost = new URL(CLOUD_URL).hostname.replace(/^www\./, '');
    const reqHost = u.hostname.replace(/^www\./, '');
    return (u.protocol === 'https:' || u.protocol === 'http:') && reqHost === cloudHost;
  } catch (e) {
    return false;
  }
}

function createWindow() {
  installSameOriginOfflineProtocol();

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'camera', 'notifications', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  mainWin = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 650,
    title: 'قيادة القوات المشتركة - قوات دفاع شبوة - شعبة الخدمات الطبية',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: false
    }
  });

  mainWin.webContents.setUserAgent(mainWin.webContents.getUserAgent() + ' HussamSoft-Windows-EXE/16.24-CloudLive');

  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (!url || url === 'about:blank' || url.startsWith('blob:') || url.startsWith('data:')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 980,
          height: 780,
          title: 'معاينة وطباعة — شعبة الخدمات الطبية',
          icon: path.join(__dirname, 'assets', 'icon.ico'),
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
        }
      };
    }
    return { action: 'deny' };
  });

  mainWin.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedUrl(url)) event.preventDefault();
  });

  buildAppMenu(mainWin);
  mainWin.maximize();
  startDesktopReconnectWatcher();
  loadOnlineOrOffline(mainWin, false);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (reconnectWatcher) clearInterval(reconnectWatcher);
  if (process.platform !== 'darwin') app.quit();
});
