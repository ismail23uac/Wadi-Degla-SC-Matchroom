const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wdPrompt', {
  answer: (value) => ipcRenderer.send('wd-prompt-answer', value)
});
