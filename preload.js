// Runs before the Matchroom page loads. Adds the two things the page needs
// from the desktop app that a browser would normally provide.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('wdDesktop', {
  isDesktopApp: true,
  checkForUpdate: () => ipcRenderer.invoke('wd-update-check'),
  installUpdate: () => ipcRenderer.invoke('wd-update-install'),
  onUpdateAvailable: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('wd-update-available', (_event, info) => callback(info));
  },
  prompt: (message, defaultValue) =>
    ipcRenderer.sendSync(
      'wd-prompt',
      message == null ? '' : String(message),
      defaultValue == null ? '' : String(defaultValue)
    )
});

webFrame.executeJavaScript(`
  // Electron has no window.prompt(); use the app's own little box instead.
  window.prompt = function (message, defaultValue) {
    return window.wdDesktop.prompt(message, defaultValue);
  };
  // Pop-out video uses a normal app window (picture-in-picture windows are
  // a browser-only feature).
  try {
    Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true, writable: true });
  } catch (e) {}
`);
