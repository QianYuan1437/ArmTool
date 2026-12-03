const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('armWindow', {
  size: () => ipcRenderer.invoke('window:size'),
  resize: (width, height) => ipcRenderer.invoke('window:resize', width, height),
  theme: (dark) => ipcRenderer.send('window:theme', dark === true),
})
