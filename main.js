// WD Matchroom desktop app (Electron).
// Shows the newest WD_Womens_First_Team_Matchroom_vNN.html from the app/ folder.

const { app, BrowserWindow, session, shell, ipcMain, dialog } = require('electron');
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

function newestAppFile() {
  const files = fs.readdirSync(APP_DIR).filter((f) => /^WD_Womens_First_Team_Matchroom_v\d+\.html$/.test(f));
  files.sort((a, b) => Number(b.match(/_v(\d+)\.html$/)[1]) - Number(a.match(/_v(\d+)\.html$/)[1]));
  if (!files.length) throw new Error('No Matchroom app file found in the app folder.');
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
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '') || newestAppFile();
    const full = path.normalize(path.join(APP_DIR, rel));
    if (!full.startsWith(APP_DIR + path.sep)) {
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
  mainWindow.loadURL(`${ORIGIN}/${encodeURIComponent(newestAppFile())}`);
}

app.on('web-contents-created', (_event, contents) => guardContents(contents));

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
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
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
