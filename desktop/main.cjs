const { app, BrowserWindow, protocol, net, session } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'armtool',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])
app.whenReady().then(() => {
  const root = path.join(app.getAppPath(), 'dist')
  protocol.handle('armtool', (request) => {
    const url = new URL(request.url)
    const target = path.resolve(
      root,
      '.' +
        decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
    )
    if (url.host !== 'studio' || !target.startsWith(root + path.sep))
      return new Response('', { status: 403 })
    return net.fetch(pathToFileURL(target).href)
  })
  session.defaultSession.setPermissionRequestHandler(
    (_wc, _permission, callback) => callback(false),
  )
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 400,
    minHeight: 540,
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.loadURL('armtool://studio/')
})
app.on('window-all-closed', () => app.quit())
