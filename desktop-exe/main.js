const { app, BrowserWindow, session, Menu } = require('electron');
const path = require('path');

const CLOUD_URL = 'https://dr-hatem.com/';
let mainWin = null;
let currentMode = 'online';

function loadOnlineOrOffline(win, forceOffline) {
  if (forceOffline) {
    currentMode = 'offline';
    win.loadFile(path.join(__dirname, 'index.html'));
    return;
  }
  currentMode = 'online';
  win.loadURL(CLOUD_URL).catch(() => {
    currentMode = 'offline';
    win.loadFile(path.join(__dirname, 'index.html'));
  });
}

function buildAppMenu(win) {
  const template = [
    {
      label: 'النظام والاتصال',
      submenu: [
        { label: '☁️ الوضع السحابي المباشر (dr-hatem.com)', click: () => loadOnlineOrOffline(win, false) },
        { label: '💻 الوضع المحلي (بدون إنترنت)', click: () => loadOnlineOrOffline(win, true) },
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
    if (urlStr.startsWith('file://')) return true;
    const u = new URL(urlStr);
    return (u.protocol === 'https:' || u.protocol === 'https:') && (u.hostname === 'dr-hatem.com' || u.hostname === 'www.dr-hatem.com');
  } catch (e) {
    return false;
  }
}

function createWindow() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'camera', 'notifications', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  mainWin = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 650,
    title: 'حسام سوفت — نظام إدارة الجرحى والمستشفيات | قوات دفاع شبوة',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: false
    }
  });

  mainWin.webContents.setUserAgent(mainWin.webContents.getUserAgent() + ' HussamSoft-Windows-EXE/16.4');
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedUrl(url)) event.preventDefault();
  });

  buildAppMenu(mainWin);
  mainWin.maximize();

  mainWin.webContents.on('did-fail-load', (event, errorCode, errorDesc, validatedURL, isMainFrame) => {
    if (isMainFrame && currentMode === 'online') {
      currentMode = 'offline';
      mainWin.loadFile(path.join(__dirname, 'index.html'));
    }
  });

  loadOnlineOrOffline(mainWin, false);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
