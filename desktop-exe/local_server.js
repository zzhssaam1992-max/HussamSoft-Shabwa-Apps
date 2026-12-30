const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 8085;
const SYNC_DIR = path.join(__dirname, 'sync_data');
const BACKUP_DIR = path.join(SYNC_DIR, 'backups');
const SYNC_FILE = path.join(SYNC_DIR, 'shabwa_sync_state.json');
const COMPLAINTS_FILE = path.join(SYNC_DIR, 'public_complaints.json');
const PRESENCE_FILE = path.join(SYNC_DIR, 'online_presence.json');

if (!fs.existsSync(SYNC_DIR)) fs.mkdirSync(SYNC_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function readComplaints() {
  if (!fs.existsSync(COMPLAINTS_FILE)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(COMPLAINTS_FILE, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function writeComplaints(list) {
  fs.writeFileSync(COMPLAINTS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function readPresenceMap() {
  if (!fs.existsSync(PRESENCE_FILE)) return {};
  try {
    const obj = JSON.parse(fs.readFileSync(PRESENCE_FILE, 'utf8'));
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
  } catch (e) { return {}; }
}

function writePresenceMap(map) {
  fs.writeFileSync(PRESENCE_FILE, JSON.stringify(map, null, 2), 'utf8');
}

function formatPresenceList(map) {
  const now = Math.floor(Date.now() / 1000);
  const items = Object.values(map || {}).filter(Boolean).map(u => {
    const ts = Number(u.lastSeenTs || 0);
    const online = !u.offline && (now - ts) <= 65;
    return Object.assign({}, u, { online, secondsAgo: Math.max(0, now - ts) });
  });
  items.sort((a, b) => (a.online !== b.online) ? (a.online ? -1 : 1) : ((b.lastSeenTs || 0) - (a.lastSeenTs || 0)));
  return items;
}

function getLanUrls() {
  const urls = [`http://127.0.0.1:${PORT}/index.html`];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${PORT}/index.html`);
      }
    }
  }
  return urls;
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sync-Key');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0];

  if (urlPath === '/api/ping') {
    let lastSyncAt = null, syncTs = 0, mtime = 0, size = 0;
    if (fs.existsSync(SYNC_FILE)) {
      try {
        const st = fs.statSync(SYNC_FILE);
        mtime = Math.floor(st.mtimeMs / 1000);
        size = st.size;
        const parsed = JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8'));
        lastSyncAt = parsed.syncedAt || null;
        syncTs = Number(parsed.syncTs) || Math.floor(st.mtimeMs);
      } catch (e) {}
    }
    let publicComplaintsMtime = 0, publicComplaintsNewCount = 0;
    if (fs.existsSync(COMPLAINTS_FILE)) {
      try {
        publicComplaintsMtime = Math.floor(fs.statSync(COMPLAINTS_FILE).mtimeMs / 1000);
        publicComplaintsNewCount = readComplaints().filter(x => x.status !== 'تمت المراجعة').length;
      } catch (e) {}
    }
    const onlineUsersCount = formatPresenceList(readPresenceMap()).filter(u => u.online).length;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, version: '16.4', urls: getLanUrls(), lastSyncAt, syncTs, mtime, size, publicComplaintsMtime, publicComplaintsNewCount, onlineUsersCount }));
    return;
  }

  if (urlPath === '/api/presence/ping' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const d = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!d || !d.username || d.isHidden) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, skipped: true }));
          return;
        }
        const role = String(d.role || 'staff').slice(0, 30);
        const username = String(d.username || '').slice(0, 100);
        const key = role + '::' + username;
        const map = readPresenceMap();
        const now = Math.floor(Date.now() / 1000);
        map[key] = {
          key,
          username,
          name: String(d.name || username).slice(0, 120),
          role,
          roleLabel: String(d.roleLabel || role).slice(0, 60),
          currentTab: String(d.currentTab || '').slice(0, 50),
          currentTabLabel: String(d.currentTabLabel || '').slice(0, 80),
          device: String(d.device || 'كمبيوتر').slice(0, 40),
          lastSeenTs: now,
          lastSeenAt: String(d.lastSeenAt || new Date().toLocaleString('ar-YE')).slice(0, 40),
          offline: false
        };
        writePresenceMap(map);
        const onlineCount = formatPresenceList(map).filter(u => u.online).length;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, onlineCount }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (urlPath === '/api/presence/logout' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const d = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (d && d.username && !d.isHidden) {
          const key = String(d.role || 'staff').slice(0, 30) + '::' + String(d.username || '').slice(0, 100);
          const map = readPresenceMap();
          if (map[key]) {
            map[key].offline = true;
            map[key].lastSeenTs = Math.floor(Date.now() / 1000);
            if (d.lastSeenAt) map[key].lastSeenAt = String(d.lastSeenAt).slice(0, 40);
            writePresenceMap(map);
          }
        }
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  if (urlPath === '/api/presence/list') {
    const users = formatPresenceList(readPresenceMap());
    const onlineCount = users.filter(u => u.online).length;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, onlineCount, serverTime: Math.floor(Date.now() / 1000), users }));
    return;
  }

  if (urlPath === '/api/public-complaint/submit' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const d = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const text = String(d.text || '').trim().slice(0, 2000);
        if (!text) throw new Error('نص الشكوى مطلوب');
        const rec = {
          id: String(d.id || ('pcmp_' + Date.now())),
          senderName: String(d.senderName || 'مقدم شكوى').trim().slice(0, 120) || 'مقدم شكوى',
          contact: String(d.contact || '').trim().slice(0, 140),
          category: String(d.category || 'شكوى عامة').trim().slice(0, 80),
          text,
          createdAt: String(d.createdAt || new Date().toLocaleString('ar-YE')),
          createdTs: Date.now(),
          status: 'جديدة',
          adminNote: ''
        };
        const list = readComplaints();
        list.unshift(rec);
        writeComplaints(list.slice(0, 500));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, complaint: rec }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (urlPath === '/api/public-complaint/get') {
    const mtime = fs.existsSync(COMPLAINTS_FILE) ? Math.floor(fs.statSync(COMPLAINTS_FILE).mtimeMs / 1000) : 0;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, complaints: readComplaints(), mtime }));
    return;
  }

  if (urlPath === '/api/public-complaint/save' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const d = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(d.complaints)) throw new Error('Invalid list');
        writeComplaints(d.complaints.slice(0, 500));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, count: d.complaints.length }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (urlPath === '/api/sync/get') {
    if (!fs.existsSync(SYNC_FILE)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'No sync data yet' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    fs.createReadStream(SYNC_FILE).pipe(res);
    return;
  }

  if (urlPath === '/api/sync/save' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        JSON.parse(body);
        if (fs.existsSync(SYNC_FILE)) {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          fs.copyFileSync(SYNC_FILE, path.join(BACKUP_DIR, `pre_sync_${stamp}.json`));
        }
        fs.writeFileSync(SYNC_FILE, body, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(__dirname, safePath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
}).listen(PORT, '0.0.0.0', () => {
  console.log('======================================================');
  console.log('  HussamSoft Shabwa Wounded System v16.4 Local Server');
  console.log('  Design & Dev: Hussam Al-Qutaibi | 774950416');
  console.log('  Open from PC or Mobile on same Wi-Fi / Hotspot:');
  getLanUrls().forEach(u => console.log('   -> ' + u));
  console.log('======================================================');
});
