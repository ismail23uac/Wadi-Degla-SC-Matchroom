// WD Matchroom desktop app (Electron).
// Shows the newest WD_Womens_First_Team_Matchroom_vNN.html from the app/ folder.

const { app, BrowserWindow, protocol, session, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const SCHEME = 'app';
const HOST = 'matchroom';
const ORIGIN = `${SCHEME}://${HOST}`;
const APP_DIR = path.join(__dirname, 'app');

// A fixed, secure origin, so projects saved inside the app (IndexedDB) stay
// in the same place for every future version of the app.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  }
]);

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

function serveAppFiles() {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== HOST) return new Response('Not found', { status: 404 });
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || newestAppFile();
      const full = path.normalize(path.join(APP_DIR, rel));
      if (!full.startsWith(APP_DIR + path.sep)) return new Response('Not found', { status: 404 });
      const data = await fs.promises.readFile(full);
      const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
      return new Response(data, { headers: { 'content-type': type } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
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
    'pointerLock'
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

  // YouTube refuses to play embedded videos when the page sends no Referer,
  // which is the case for a desktop app. Add one for YouTube requests only.
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*', '*://*.ytimg.com/*', '*://*.googlevideo.com/*'] },
    (details, callback) => {
      const headers = details.requestHeaders;
      const ref = headers.Referer || headers.referer || '';
      if (!/^https?:\/\//i.test(ref)) {
        delete headers.referer;
        headers.Referer = 'https://www.youtube.com/';
      }
      callback({ requestHeaders: headers });
    }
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

app.whenReady().then(() => {
  serveAppFiles();
  setUpSession();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
