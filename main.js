// WD Matchroom desktop app (Electron).
// Shows the newest WD_Womens_First_Team_Matchroom_vNN.html from the app/ folder.

const { app, BrowserWindow, session, shell, ipcMain, dialog, net, Notification } = require('electron');
const crypto = require('crypto');
const os = require('os');
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

// Matchroom runs from a private address on this computer only
// (http://localhost:41723). YouTube accepts embeds from localhost, and the
// fixed port keeps projects saved inside the app (IndexedDB) in the same place
// for every future version of the app.
const PORT = 41723;
const ORIGIN = `http://localhost:${PORT}`;
const APP_DIR = path.join(__dirname, 'app');
const PKG = require('./package.json');

// "Update now" in Settings downloads the newest Matchroom file from the
// GitHub releases into this folder (inside the app's own data folder).
const UPDATE_REPO = PKG.matchroom.updateRepo;
const SHELL = PKG.matchroom.shell;
const APP_FILE_RE = /^WD_Womens_First_Team_Matchroom_v(\d+)\.html$/;
let UPDATE_DIR = null;

if (process.platform === 'win32') app.setAppUserModelId('com.wadidegla.matchroom');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

function appFiles() {
  const list = [];
  for (const dir of [APP_DIR, UPDATE_DIR]) {
    if (!dir) continue;
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {}
    for (const name of names) {
      const m = name.match(APP_FILE_RE);
      if (m) list.push({ name, dir, version: Number(m[1]) });
    }
  }
  return list.sort((a, b) => b.version - a.version);
}

function newestAppFile() {
  const files = appFiles();
  if (!files.length) throw new Error('No Matchroom app file found.');
  return files[0];
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json'
};

const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]);

async function handleRequest(req, res) {
  try {
    if (!ALLOWED_HOSTS.has(String(req.headers.host || '').toLowerCase()) || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    const pathname = new URL(req.url, ORIGIN).pathname;
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '') || newestAppFile().name;
    const hit = APP_FILE_RE.test(rel) ? appFiles().find((f) => f.name === rel) : null;
    const base = hit ? hit.dir : APP_DIR;
    const full = path.normalize(path.join(base, rel));
    if (!full.startsWith(base + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    const data = await fs.promises.readFile(full);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
}

// Serve the app folder on this computer only (never on the network).
function serveAppFiles() {
  const listen = (host) =>
    new Promise((resolve, reject) => {
      const server = http.createServer(handleRequest);
      server.once('error', reject);
      server.listen(PORT, host, () => resolve(server));
    });
  return listen('127.0.0.1').then(() => listen('::1').catch(() => null));
}

function isOwnPage(url) {
  return url.startsWith(ORIGIN + '/');
}

// Links to websites open in the normal web browser; pop-out windows the app
// makes itself (blank windows, blob pages) stay inside the app.
function guardContents(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (!url || url === 'about:blank' || url.startsWith('blob:') || isOwnPage(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#000000' }
      };
    }
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (isOwnPage(url) || url.startsWith('blob:')) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
}

function setUpSession() {
  const ses = session.defaultSession;

  // Only the permissions Matchroom uses. Everything else is refused.
  const allowed = new Set([
    'fullscreen',
    'media',
    'display-capture',
    'fileSystem',
    'clipboard-sanitized-write',
    'pointerLock',
    'mediaKeySystem'
  ]);
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  // "Record this window" (used by YouTube renders): record the Matchroom
  // window itself, without the browser's screen picker.
  ses.setDisplayMediaRequestHandler(
    (request, callback) => {
      const frame = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.mainFrame : request.frame;
      try {
        callback(request.audioRequested ? { video: frame, audio: frame } : { video: frame });
      } catch {
        callback({ video: frame });
      }
    },
    { useSystemPicker: false }
  );
}

// window.prompt() does not exist in Electron, so Matchroom's "type a name"
// boxes are shown in a small window instead (see preload.js).
ipcMain.on('wd-prompt', (event, message, defaultValue) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  let done = false;
  const box = new BrowserWindow({
    parent,
    modal: true,
    width: 460,
    height: 200,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: 'WD Matchroom',
    autoHideMenuBar: true,
    backgroundColor: '#141414',
    webPreferences: {
      preload: path.join(__dirname, 'prompt-preload.js'),
      contextIsolation: true,
      sandbox: true
    }
  });
  const finish = (value) => {
    if (done) return;
    done = true;
    event.returnValue = typeof value === 'string' ? value : null;
    if (!box.isDestroyed()) box.destroy();
  };
  box.webContents.ipc.once('wd-prompt-answer', (_e, value) => finish(value));
  box.on('closed', () => finish(null));
  box.once('ready-to-show', () => box.show());
  box.loadFile(path.join(__dirname, 'prompt.html'), {
    query: { m: String(message || ''), d: String(defaultValue || '') }
  });
});

// ---- Save all into a folder (v28) ----
// The folder is chosen with the normal Mac / Windows folder dialog and
// remembered for next time. Matchroom only writes into folders chosen here.
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'matchroom-settings.json');
function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')) || {};
  } catch {
    return {};
  }
}
function writeSettings(o) {
  try {
    fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(o));
  } catch {}
}
const allowedDirs = new Set();
const folderInfo = (dir) => ({ path: dir, name: path.basename(dir) || dir });

ipcMain.handle('wd-folder-pick', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const last = readSettings().saveDir;
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose a folder for finished videos',
    buttonLabel: 'Use this folder',
    defaultPath: last && fs.existsSync(last) ? last : app.getPath('videos'),
    properties: ['openDirectory', 'createDirectory', 'promptToCreate']
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return null;
  const dir = r.filePaths[0];
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.access(dir, fs.constants.W_OK);
  allowedDirs.add(dir);
  writeSettings({ ...readSettings(), saveDir: dir });
  return folderInfo(dir);
});

ipcMain.handle('wd-folder-last', async () => {
  const dir = readSettings().saveDir;
  if (!dir) return null;
  try {
    if (!(await fs.promises.stat(dir)).isDirectory()) return null;
    await fs.promises.access(dir, fs.constants.W_OK);
  } catch {
    return null;
  }
  allowedDirs.add(dir);
  return folderInfo(dir);
});

ipcMain.handle('wd-folder-forget', () => {
  const st = readSettings();
  delete st.saveDir;
  writeSettings(st);
  return true;
});

ipcMain.handle('wd-folder-open', (_event, dir) => (allowedDirs.has(dir) ? shell.openPath(dir) : 'Folder not chosen in Matchroom'));

const writes = new Map();
let writeId = 0;
function safeFileName(n) {
  let b = path
    .basename(String(n || 'video.mp4'))
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim();
  if (!b || b === '.' || b === '..') b = 'video.mp4';
  return b.slice(0, 180);
}

ipcMain.handle('wd-save-begin', async (_event, dir, name) => {
  if (!allowedDirs.has(dir)) throw new Error('This folder was not chosen in Matchroom. Choose it again.');
  await fs.promises.access(dir, fs.constants.W_OK);
  const base = safeFileName(name),
    ext = path.extname(base),
    stem = base.slice(0, base.length - ext.length);
  let final = base;
  for (let n = 2; fs.existsSync(path.join(dir, final)); n++) final = `${stem} (${n})${ext}`;
  const tmp = path.join(dir, `.${final}.part`);
  const fh = await fs.promises.open(tmp, 'w');
  const id = ++writeId;
  writes.set(id, { fh, tmp, dest: path.join(dir, final), name: final });
  return { id, name: final };
});

ipcMain.handle('wd-save-chunk', async (_event, id, chunk) => {
  const w = writes.get(id);
  if (!w) throw new Error('The save was interrupted.');
  await w.fh.write(Buffer.from(chunk));
  return true;
});

ipcMain.handle('wd-save-end', async (_event, id) => {
  const w = writes.get(id);
  if (!w) throw new Error('The save was interrupted.');
  writes.delete(id);
  await w.fh.close();
  let dest = w.dest;
  if (fs.existsSync(dest)) {
    const ext = path.extname(dest),
      stem = dest.slice(0, dest.length - ext.length);
    for (let n = 2; fs.existsSync(dest); n++) dest = `${stem} (${n})${ext}`;
  }
  await fs.promises.rename(w.tmp, dest);
  return { name: path.basename(dest) };
});

ipcMain.handle('wd-save-abort', async (_event, id) => {
  const w = writes.get(id);
  if (!w) return true;
  writes.delete(id);
  try {
    await w.fh.close();
  } catch {}
  fs.promises.unlink(w.tmp).catch(() => {});
  return true;
});

// ---- Update now (Settings) ----
const RELEASES_PAGE = `https://github.com/${UPDATE_REPO}/releases/latest`;

async function fetchLatest() {
  const res = await net.fetch(`https://github.com/${UPDATE_REPO}/releases/latest/download/latest.json?t=${Date.now()}`, {
    cache: 'no-store'
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const info = await res.json();
  const version = Number(info.version);
  const m = String(info.file || '').match(APP_FILE_RE);
  if (!Number.isInteger(version) || !m || Number(m[1]) !== version || !/^[0-9a-f]{64}$/.test(String(info.sha256))) {
    throw new Error('The update information on GitHub is not in the expected form.');
  }
  return { version, file: info.file, sha256: info.sha256, shell: Number(info.shell) || 0 };
}

async function checkForUpdate() {
  try {
    const current = newestAppFile().version;
    const latest = await fetchLatest();
    if (latest.version <= current) return { status: 'current', current, latest: latest.version };
    if (latest.shell > SHELL)
      return canSelfInstall()
        ? { status: 'available', full: true, current, latest: latest.version }
        : { status: 'needs-installer', current, latest: latest.version, page: RELEASES_PAGE };
    return { status: 'available', current, latest: latest.version };
  } catch (err) {
    return {
      status: 'error',
      message: `Could not check for updates. Check the internet connection and try again. (${err && err.message})`
    };
  }
}

// ---- Full update: new desktop app from the Releases page (v29) ----
// Used when a new version also changes the desktop app itself. Downloads the
// installer for this computer, installs it and reopens Matchroom.
function sendProgress(f) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wd-update-progress', f);
}

function macAppPath() {
  const p = path.resolve(process.execPath, '..', '..', '..');
  return p.endsWith('.app') ? p : null;
}

function canSelfInstall() {
  if (!app.isPackaged) return false;
  if (process.platform === 'win32') return true;
  if (process.platform === 'darwin') {
    const a = macAppPath();
    if (!a || a.startsWith('/Volumes/') || a.includes('/AppTranslocation/')) return false;
    try {
      fs.accessSync(path.dirname(a), fs.constants.W_OK);
      fs.accessSync(a, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function downloadTo(url, dest) {
  const res = await net.fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const total = Number(res.headers.get('content-length')) || 0;
  const fh = await fs.promises.open(dest, 'w');
  let got = 0,
    lastSent = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      await fh.write(value);
      got += value.length;
      if (total && Date.now() - lastSent > 250) {
        lastSent = Date.now();
        sendProgress(got / total);
      }
    }
  } finally {
    await fh.close();
  }
  if (total && got !== total) throw new Error('The download was incomplete. Please try again.');
  sendProgress(1);
}

const run = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: 180000 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(stdout)))
  );

async function installFullApp(version) {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wd-matchroom-update-'));
  const base = `https://github.com/${UPDATE_REPO}/releases/download/v${version}/`;

  if (process.platform === 'win32') {
    const exe = path.join(tmp, `WD-Matchroom-v${version}-Windows-Setup.exe`);
    await downloadTo(base + encodeURIComponent(path.basename(exe)), exe);
    // Wait a moment for Matchroom to close, then install silently and reopen it.
    const line = `ping -n 3 127.0.0.1 >nul & "${exe}" /S --force-run`;
    spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true
    }).unref();
    setTimeout(() => app.quit(), 400);
    return;
  }

  // macOS: unpack the new app next to the old one, then swap them after Matchroom closes.
  const appPath = macAppPath();
  const dmg = path.join(tmp, 'update.dmg');
  await downloadTo(base + encodeURIComponent(`WD-Matchroom-v${version}-Mac.dmg`), dmg);
  const mnt = path.join(tmp, 'mnt');
  await fs.promises.mkdir(mnt);
  await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mnt, dmg]);
  let staged;
  try {
    const name = (await fs.promises.readdir(mnt)).find((n) => n.endsWith('.app'));
    if (!name) throw new Error('The installer did not contain the app.');
    staged = path.join(path.dirname(appPath), `.${path.basename(appPath, '.app')} update ${version}.app`);
    await fs.promises.rm(staged, { recursive: true, force: true });
    await run('/usr/bin/ditto', [path.join(mnt, name), staged]);
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mnt, '-force']).catch(() => {});
  }
  const script = path.join(tmp, 'swap.sh');
  await fs.promises.writeFile(
    script,
    [
      '#!/bin/bash',
      'APP="$1"; NEW="$2"; PID="$3"',
      'for i in $(seq 1 120); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done',
      'rm -rf "$APP.old"',
      'if mv "$APP" "$APP.old"; then',
      '  if mv "$NEW" "$APP"; then rm -rf "$APP.old"; else mv "$APP.old" "$APP"; fi',
      'fi',
      '/usr/bin/xattr -dr com.apple.quarantine "$APP" 2>/dev/null',
      'open "$APP"',
      ''
    ].join('\n'),
    { mode: 0o755 }
  );
  spawn('/bin/bash', [script, appPath, staged, String(process.pid)], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 400);
}

let installing = false;
async function installUpdate() {
  if (installing) return { status: 'error', message: 'An update is already being installed.' };
  installing = true;
  try {
    const current = newestAppFile().version;
    const latest = await fetchLatest();
    if (latest.version <= current) return { status: 'current', current };
    if (latest.shell > SHELL) {
      if (!canSelfInstall()) return { status: 'needs-installer', latest: latest.version, page: RELEASES_PAGE };
      await installFullApp(latest.version);
      return { status: 'restarting', version: latest.version };
    }
    const res = await net.fetch(
      `https://github.com/${UPDATE_REPO}/releases/download/v${latest.version}/${encodeURIComponent(latest.file)}`,
      { cache: 'no-store' }
    );
    if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
    const data = Buffer.from(await res.arrayBuffer());
    const sum = crypto.createHash('sha256').update(data).digest('hex');
    if (sum !== latest.sha256) throw new Error('The downloaded file was incomplete. Please try again.');
    await fs.promises.mkdir(UPDATE_DIR, { recursive: true });
    const tmp = path.join(UPDATE_DIR, latest.file + '.part');
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, path.join(UPDATE_DIR, latest.file));
    // Keep the newest two downloaded versions, remove older ones.
    appFiles()
      .filter((f) => f.dir === UPDATE_DIR)
      .slice(2)
      .forEach((f) => fs.promises.unlink(path.join(UPDATE_DIR, f.name)).catch(() => {}));
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(`${ORIGIN}/${encodeURIComponent(newestAppFile().name)}`);
      }
    }, 1200);
    return { status: 'installed', version: latest.version };
  } catch (err) {
    return { status: 'error', message: `The update could not be installed. ${err && err.message}` };
  } finally {
    installing = false;
  }
}

ipcMain.handle('wd-update-check', () => checkForUpdate());
ipcMain.handle('wd-update-install', () => installUpdate());

// ---- New-version notification ----
// Checks GitHub a few seconds after Matchroom opens and then every 3 hours.
// A new version shows a system notification and a banner inside Matchroom.
const CHECK_EVERY_MS = 3 * 60 * 60 * 1000;
let notifiedVersion = 0;
let lastNotification = null; // keep a reference so the click still works

function showMatchroom() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function notifyIfUpdate() {
  const r = await checkForUpdate();
  if (r.status !== 'available' && r.status !== 'needs-installer') return;
  if (r.latest <= notifiedVersion) return;
  notifiedVersion = r.latest;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wd-update-available', r);
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: `Matchroom version ${r.latest} is ready`,
    body:
      r.status === 'available'
        ? 'Click Update now in Matchroom to get it. Your projects stay as they are.'
        : 'This version needs the new installer. Click to open the download page.'
  });
  n.on('click', () => {
    if (r.status === 'needs-installer') shell.openExternal(r.page);
    showMatchroom();
  });
  n.show();
  lastNotification = n;
}

function startUpdateChecks() {
  setTimeout(() => notifyIfUpdate().catch(() => {}), 8000);
  setInterval(() => notifyIfUpdate().catch(() => {}), CHECK_EVERY_MS);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#0b0b0b',
    title: "WD's Women's First Team Matchroom",
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.loadURL(`${ORIGIN}/${encodeURIComponent(newestAppFile().name)}`);
}

app.on('web-contents-created', (_event, contents) => guardContents(contents));

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  UPDATE_DIR = path.join(app.getPath('userData'), 'app-updates');
  try {
    await serveAppFiles();
  } catch (err) {
    dialog.showErrorBox(
      'WD Matchroom could not start',
      `Another program on this computer is using port ${PORT}, which Matchroom needs. Restart the computer and open Matchroom again.\n\n(${err && err.message})`
    );
    app.quit();
    return;
  }
  setUpSession();
  createWindow();
  startUpdateChecks();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
