const { app, BrowserWindow, session, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const CLOUD_URL = 'https://dr-hatem.com/';
let mainWin = null;
let currentMode = 'online';
let lastOfflineDetected = false;
let reconnectWatcher = null;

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

function resolveBundledOfflineFile(pathname) {
  if (!pathname || pathname === '/' || pathname === '/index.html') {
    return path.join(__dirname, 'index.html');
  }
  if (pathname === '/manifest.json') return path.join(__dirname, 'manifest.json');
  if (pathname === '/sw.js') return path.join(__dirname, 'sw.js');
  if (pathname.startsWith('/assets/') && !pathname.includes('..')) {
    return path.join(__dirname, pathname.replace(/^\//, ''));
  }
  return null;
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
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 5000);
          const resp = await session.defaultSession.fetch(request, {
            bypassCustomProtocolHandlers: true,
            signal: ctrl.signal
          });
          clearTimeout(timer);
          if (resp && resp.ok) {
            if (lastOfflineDetected) {
              lastOfflineDetected = false;
              triggerRendererReconnectSync();
            }
            return resp;
          }
          throw new Error('HTTP ' + (resp ? resp.status : 'ERR'));
        } catch (err) {
          const u = new URL(reqUrl);
          const localFile = resolveBundledOfflineFile(u.pathname);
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
    win.loadFile(path.join(__dirname, 'index.html'));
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

function buildAppMenu(win) {
  const template = [
    {
      label: 'النظام والاتصال',
      submenu: [
        { label: '☁️ الوضع السحابي الموحّد (يعمل مع وبدون إنترنت تلقائياً)', click: () => loadOnlineOrOffline(win, false) },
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

  mainWin.webContents.setUserAgent(mainWin.webContents.getUserAgent() + ' HussamSoft-Windows-EXE/16.22');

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
