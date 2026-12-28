const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('armWindow', {
  onMaximized: (callback) => {
    ipcRenderer.on('window:maximized', (_event, maximized) =>
      callback(maximized),
    )
  },
  trayPreference: (enabled) =>
    ipcRenderer.invoke('window:trayPreference', enabled),
  togglePin: () => ipcRenderer.invoke('window:pin'),
  checkUpdate: () => ipcRenderer.invoke('window:update'),
  size: () => ipcRenderer.invoke('window:size'),
  resize: (width, height) => ipcRenderer.invoke('window:resize', width, height),
  action: (action) => ipcRenderer.send('window:action', action),
})
