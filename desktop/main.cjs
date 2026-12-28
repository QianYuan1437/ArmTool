const {
  app,
  Tray,
  Menu,
  nativeImage,
  BrowserWindow,
  protocol,
  net,
  shell,
  session,
  screen,
  ipcMain,
} = require('electron')
const { checkUpdate } = require('./updates.cjs')
const path = require('node:path')
const fs = require('node:fs')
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
if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(start)

function start() {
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
  const stateFile = path.join(app.getPath('userData'), 'window-size.json')
  let saved = {}
  try {
    saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}
  } catch {}
  const closeBehavior = saved.closeBehavior === 'minimize' ? 'minimize' : 'exit'
  let quitting = false,
    tray,
    minimizeToTray = saved.minimizeToTray === true
  app.on('before-quit', () => {
    quitting = true
    tray?.destroy()
    tray = null
  })
  const area = screen.getPrimaryDisplay().workAreaSize
  function clamp(value, min, max, fallback) {
    return Math.min(
      max,
      Math.max(
        Math.min(min, max),
        Number.isSafeInteger(value) ? value : fallback,
      ),
    )
  }
  const window = new BrowserWindow({
    width: clamp(saved.width, 400, area.width, 1320),
    height: clamp(saved.height, 420, area.height, 800),
    minWidth: Math.min(400, area.width),
    minHeight: Math.min(420, area.height),
    resizable: true,
    frame: false,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  function restore() {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    tray?.destroy()
    tray = null
  }
  app.on('second-instance', restore)
  app.on('activate', restore)
  function minimize(trayRequested = minimizeToTray) {
    if (trayRequested) {
      try {
        if (!tray) {
          const img = nativeImage.createFromPath(path.join(root, 'icon.png'))
          if (img.isEmpty()) throw Error('Missing tray icon')
          tray = new Tray(img.resize({ width: 32, height: 32 }))
          tray.setToolTip('ArmTool · 点击恢复窗口')
          tray.setContextMenu(
            Menu.buildFromTemplate([
              { label: '显示 ArmTool', click: restore },
              { type: 'separator' },
              { label: '退出软件', click: () => app.quit() },
            ]),
          )
          tray.on('click', restore)
          tray.on('double-click', restore)
        }
        window.hide()
        return
      } catch (error) {
        tray?.destroy()
        tray = null
        console.warn('Tray:', error.message)
      }
    }
    window.minimize()
  }
  function trusted(event) {
    return (
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame &&
      event.senderFrame.url.startsWith('armtool://studio/')
    )
  }
  function sizes() {
    const { width, height } = window.getNormalBounds()
    const area = screen.getDisplayMatching(window.getBounds()).workArea
    return {
      width,
      height,
      maximized: window.isMaximized(),
      pinned: window.isAlwaysOnTop(),
      minimizeToTray,
      minWidth: Math.min(area.width, 400),
      minHeight: Math.min(area.height, 420),
      maxWidth: area.width,
      maxHeight: area.height,
    }
  }
  function remember() {
    const { width, height } = window.getNormalBounds()
    const tmp = stateFile + '.' + process.pid + '.tmp'
    try {
      fs.writeFileSync(
        tmp,
        JSON.stringify({
          width,
          height,
          maximized: window.isMaximized(),
          closeBehavior,
          minimizeToTray,
        }),
      )
      fs.renameSync(tmp, stateFile)
    } catch (error) {
      console.warn('Window size:', error.message)
    }
  }
  ipcMain.handle('window:pin', (event) => {
    if (!trusted(event)) throw Error('窗口不可用')
    const pin = !window.isAlwaysOnTop()
    window.setAlwaysOnTop(pin)
    // Windows can reject the floating level for a frameless window filling the work area.
    if (process.platform === 'win32' && pin && !window.isAlwaysOnTop())
      window.setAlwaysOnTop(true, 'pop-up-menu')
    return window.isAlwaysOnTop()
  })
  ipcMain.handle('window:update', (event) => {
    if (!trusted(event)) throw Error('窗口不可用')
    return checkUpdate(app.getVersion(), net.fetch)
  })
  ipcMain.handle('window:size', (event) => {
    if (trusted(event)) return sizes()
  })
  ipcMain.handle('window:resize', (event, width, height) => {
    if (!trusted(event)) throw Error('窗口不可用')
    const limits = sizes()
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < limits.minWidth ||
      height < limits.minHeight ||
      width > limits.maxWidth ||
      height > limits.maxHeight
    )
      throw Error('尺寸超出当前屏幕工作区')
    if (window.isMaximized()) window.unmaximize()
    const area = screen.getDisplayMatching(window.getBounds()).workArea
    const { x, y } = window.getBounds()
    window.setBounds({
      width,
      height,
      x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    })
    remember()
    return sizes()
  })
  ipcMain.handle('window:trayPreference', (event, enabled) => {
    if (!trusted(event) || typeof enabled !== 'boolean')
      throw Error('窗口不可用')
    minimizeToTray = enabled
    remember()
    return minimizeToTray
  })
  ipcMain.on('window:action', (event, action) => {
    if (!trusted(event)) return
    if (action === 'releases')
      shell
        .openExternal('https://github.com/QianYuan1437/ArmTool/releases/latest')
        .catch(console.warn)
    if (action === 'minimize') minimize()
    if (action === 'tray') minimize(true)
    if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize()
      else window.maximize()
    }
    if (action === 'close') window.close()
    if (action === 'exit') app.quit()
  })
  for (const name of ['maximize', 'unmaximize']) {
    window.on(name, () =>
      window.webContents.send('window:maximized', window.isMaximized()),
    )
  }
  window.on('query-session-end', () => {
    quitting = true
  })
  window.on('close', (event) => {
    remember()
    if (!quitting && closeBehavior === 'minimize') {
      event.preventDefault()
      minimize()
    }
  })
  window.once('ready-to-show', () => {
    if (saved.maximized === true) window.maximize()
    window.show()
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.loadURL('armtool://studio/')
}
app.on('window-all-closed', () => app.quit())
