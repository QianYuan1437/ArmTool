import { checkEditing } from './check-editing.mjs'
import { checkWorkbench } from './check-workbench.mjs'
import { checkJointInput } from './check-joint-input.mjs'
// Exercise the actual packaged Electron protocol, assets and renderer on both desktop runners.
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { _electron } from 'playwright-core'

const profile = await mkdtemp(path.join(tmpdir(), 'armtool-smoke-'))
const launchOptions = {
  executablePath: path.resolve(
    process.platform === 'win32'
      ? 'release/win-unpacked/ArmTool.exe'
      : 'release/linux-unpacked/armtool',
  ),
  args: [
    '--user-data-dir=' + profile,
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
  ],
  timeout: 60000,
}
let expectedSize
const app = await _electron.launch(launchOptions)
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForFunction(
    () => document.querySelector('#dof')?.textContent.includes('7'),
    null,
    { timeout: 60000 },
  )
  assert.equal(
    await page.locator('#scene canvas:not(.jointOverlay)').count(),
    1,
  )
  await checkJointInput(page)
  await checkEditing(page)
  await checkWorkbench(page)
  const bundle = await app.evaluate(({ app }) => {
    const fs = process.getBuiltinModule('fs'),
      path = process.getBuiltinModule('path')
    return {
      hasThree: fs.existsSync(
        path.join(app.getAppPath(), 'node_modules', 'three'),
      ),
      license: fs.readFileSync(
        path.join(app.getAppPath(), 'dist/licenses/three.txt'),
        'utf8',
      ),
      locales:
        process.platform === 'win32'
          ? fs
              .readdirSync(path.join(path.dirname(process.execPath), 'locales'))
              .sort()
          : null,
    }
  })
  assert.equal(bundle.hasThree, false)
  assert.match(bundle.license, /three.js authors/)
  if (bundle.locales)
    assert.deepEqual(bundle.locales, ['en-US.pak', 'zh-CN.pak'])
  await page.selectOption('#model', 'sr3')
  await page.waitForFunction(() =>
    document.querySelector('#dof').textContent.includes('6'),
  )
  await page.keyboard.press('Control+2')
  assert.equal(
    await page.locator('#ikTab').getAttribute('aria-selected'),
    'true',
  )
  await page.keyboard.press('Control+1')
  assert.equal(
    await page.locator('#jointTab').getAttribute('aria-selected'),
    'true',
  )
  if (process.platform === 'win32') {
    await page.click('#winPin')
    await page.waitForFunction(
      () =>
        document.querySelector('#winPin').getAttribute('aria-pressed') ===
        'true',
    )
    await page.click('#winPin')
    await page.waitForFunction(
      () =>
        document.querySelector('#winPin').getAttribute('aria-pressed') ===
        'false',
    )
    await page.click('#winMax')
    await page.waitForFunction(
      () => document.querySelector('#winMax').title === '还原窗口',
    )
    await page.click('#winMax')
    await page.waitForFunction(
      () => document.querySelector('#winMax').title === '最大化',
    )
  }
  await page.click('#dhOpen')
  await page.keyboard.press('Control+3')
  assert.equal(
    await page.locator('#jointTab').getAttribute('aria-selected'),
    'true',
  )
  await page.click('#applyDH')
  await page.waitForFunction(() =>
    document.querySelector('#dof').textContent.includes('3'),
  )
  await page.click('#ikTab')
  await page.click('#solve')
  await page.waitForFunction(() =>
    document.querySelector('#ikResult').textContent.includes('已达到目标'),
  )
  await page.selectOption('#targetMode', 'random')
  const random = await page.locator('#target0').inputValue()
  await page.click('#resample')
  assert.notEqual(await page.locator('#target0').inputValue(), random)
  await page.selectOption('#targetMode', 'drag')
  await page.selectOption('#dragMode', 'rotate')
  await page.check('#liveSolve')
  const before = await page.locator('#target0').inputValue()
  await page.locator('#viewBall').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#target0').inputValue(), before)
  await page.click('#openSettings')
  await page.click('[data-mode=dark]')
  await page.click('[data-accent=teal]')
  await page.getByText('紧凑', { exact: true }).click()
  await page.uncheck('#showGrid')
  await page.waitForFunction(
    () => Number(document.querySelector('#windowWidth').value) > 0,
  )
  const width = Math.min(
    1024,
    Number(await page.locator('#windowWidth').getAttribute('max')),
  )
  const height = Math.min(
    680,
    Number(await page.locator('#windowHeight').getAttribute('max')),
  )
  expectedSize = { width, height }
  await page.fill('#windowWidth', String(width))
  await page.fill('#windowHeight', String(height))
  await page.locator('#windowForm button').click()
  await page.waitForFunction(
    ([w, h]) =>
      window.armWindow.size().then((v) => v.width === w && v.height === h),
    [width, height],
  )
  assert.equal(await page.locator('#closeCard select').count(), 0)
  const fields = await Promise.all(
    ['#windowWidth', '#windowHeight', '#windowForm button'].map((id) =>
      page.locator(id).boundingBox(),
    ),
  )
  assert(
    fields.every(
      (box) =>
        Math.abs(box.y + box.height - fields[0].y - fields[0].height) < 2,
    ),
  )
  if (process.platform === 'win32') {
    await page.check('#minToTray')
    await page.waitForFunction(() =>
      window.armWindow.size().then((s) => s.minimizeToTray),
    )
    await page.click('#winMin')
    assert.equal(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isVisible(),
      ),
      false,
    )
    await app.evaluate(({ app }) => app.emit('second-instance'))
    await page.waitForFunction(() => !document.hidden)
    await page.uncheck('#minToTray')
    await page.waitForFunction(() =>
      window.armWindow.size().then((s) => !s.minimizeToTray),
    )
  }
  await page.click('#minimizeNow')
  if (process.platform === 'win32') {
    assert(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isMinimized(),
      ),
    )
  }
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.restore()
    window.show()
  })
  await page.click('#jointTab')
  await page.reload()
  await page.waitForFunction(() =>
    document.querySelector('#dof')?.textContent.includes('7'),
  )
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await page.locator('#showGrid').isChecked(), false)
  assert.equal(await page.getAttribute('html', 'data-density'), 'compact')
  assert.equal(
    await page.getAttribute('[data-accent=teal]', 'aria-pressed'),
    'true',
  )
  const layout = await page.evaluate(() => {
    const scroll = document.querySelector('.workspaceScroll')
    const rail = document.querySelector('.rail').getBoundingClientRect()
    const button = document.querySelector('#jointTab').getBoundingClientRect()
    scroll.scrollTop = scroll.scrollHeight
    const bottom = scroll.scrollTop + scroll.clientHeight
    return {
      aligned:
        Math.abs(rail.top + rail.bottom - button.top - button.bottom) < 2,
      panelsFit: ['.parameters', '.work', '.trajectory', '#joints'].every(
        (selector) => {
          const panel = document.querySelector(selector)
          return panel.scrollWidth <= panel.clientWidth + 1
        },
      ),
      bottom: Math.abs(scroll.scrollHeight - bottom) <= 1,
      fixed:
        document.querySelector('.rail').getBoundingClientRect().top ===
        rail.top,
      documentFits: document.scrollingElement.scrollHeight === innerHeight,
      fitsWidth: scroll.scrollWidth === scroll.clientWidth,
    }
  })
  assert(Object.values(layout).every(Boolean), JSON.stringify(layout))
  await page.click('#play')
  await page.waitForFunction(
    () => Number(document.querySelector('#scrub').value) > 0.1,
  )
  await page.click('#ikTab')
  await page.selectOption('#targetMode', 'manual')
  await page.fill('#target0', '99999')
  await page.click('#play')
  await page.waitForFunction(() =>
    document
      .querySelector('#logList li.warning')
      ?.textContent.includes('未收敛'),
  )
  await page.click('#toggleLog')
  await page.selectOption('#logFilter', 'warning')
  assert.match(await page.locator('#logList').innerText(), /未收敛/)
  await page.click('#copyPose')
  const z = Number(await page.locator('#target2').inputValue())
  await page.fill('#target2', String(z - 12))
  await page.click('#play')
  await page.waitForFunction(
    () => Number(document.querySelector('#scrub').value) > 0.05,
  )
  await page.click('#play')
  const progress = await page.locator('#scrub').inputValue()
  await page.waitForTimeout(120)
  assert.equal(await page.locator('#scrub').inputValue(), progress)
  await page.selectOption('#targetPath', 'iterations')
  await page.click('#play')
  await page.waitForFunction(
    () => Number(document.querySelector('#scrub').value) > 0.1,
  )
  assert.deepEqual(errors, [])
} finally {
  await app.close()
}

const reopened = await _electron.launch(launchOptions)
let exited = false
try {
  const page = await reopened.firstWindow()
  await page.waitForFunction(() => !!window.armWindow)
  const { width, height } = await page.evaluate(() => window.armWindow.size())
  assert.deepEqual({ width, height }, expectedSize)
  await page.click('#openSettings')
  const processExit = new Promise((resolve) =>
    reopened.process().once('exit', resolve),
  )
  const closed = reopened.waitForEvent('close', { timeout: 15000 })
  await Promise.all([
    closed,
    page.click('#exitNow').catch((error) => {
      // Electron may finish quitting before Chromium acknowledges the click.
      if (
        !error.message.includes(
          'Target page, context or browser has been closed',
        )
      )
        throw error
    }),
  ])
  exited = true
  assert.equal(await processExit, 0)
} finally {
  if (!exited) await reopened.close()
}
