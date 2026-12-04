const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('armWindow', {
  onMaximized: (callback) => {
    ipcRenderer.on('window:maximized', (_event, maximized) =>
      callback(maximized),
    )
  },
  size: () => ipcRenderer.invoke('window:size'),
  resize: (width, height) => ipcRenderer.invoke('window:resize', width, height),
  setCloseBehavior: (mode) => ipcRenderer.invoke('window:close-behavior', mode),
  action: (action) => ipcRenderer.send('window:action', action),
})
