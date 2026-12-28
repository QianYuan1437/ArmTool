import { checkJointInput } from './check-joint-input.mjs'
// Run against the debug APK on a local emulator: node tools/check-android-ui.mjs emulator-5572
import assert from 'node:assert/strict'
import { _android } from 'playwright-core'

const serial = process.argv[2]
assert(serial?.startsWith('emulator-'), 'Specify an emulator serial')
const devices = await _android.devices({ omitDriverInstall: true })
const device = devices.find((item) => item.serial() === serial)
assert(device, 'Emulator not connected')
const shell = async (command) => (await device.shell(command)).toString().trim()
const autoRotate = await shell('settings get system accelerometer_rotation')
const rotation = await shell('settings get system user_rotation')
const ime = await shell('settings get secure show_ime_with_hard_keyboard')
const errors = []
try {
  await shell('settings put system accelerometer_rotation 0')
  await shell('settings put system user_rotation 0')
  await shell('settings put secure show_ime_with_hard_keyboard 1')
  await shell('am force-stop io.armtool.studio')
  await shell('am start -W -n io.armtool.studio/io.armtool.MainActivity')
  const page = await (await device.webView({ pkg: 'io.armtool.studio' })).page()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForFunction(() =>
    document.querySelector('#dof')?.textContent.includes('7'),
  )
  assert.equal(
    await page.getAttribute('.rail', 'aria-orientation'),
    'horizontal',
  )
  await shell('uiautomator dump /sdcard/armtool-layout.xml')
  const xml = await shell('cat /sdcard/armtool-layout.xml')
  assert.match(xml, /class="android.webkit.WebView"[^>]*bounds="\[0,0\]/)
  async function checkDock() {
    const layout = await page.evaluate(() => {
      const bounds = (selector) =>
        document.querySelector(selector).getBoundingClientRect()
      const dock = bounds('.railShell'),
        scroll = bounds('.workspaceScroll')
      const buttons = [...document.querySelectorAll('[role=tab]')].map((b) =>
        b.getBoundingClientRect(),
      )
      return {
        top: scroll.top,
        bottom: dock.bottom,
        height: innerHeight,
        gap: dock.top - scroll.bottom,
        fullWidth: Math.abs(dock.width - innerWidth) < 1,
        aligned: buttons.every(
          (b) => b.top === buttons[0].top && b.height >= 40,
        ),
        fits:
          document.querySelector('.workspaceScroll').scrollWidth <=
          scroll.width + 1,
      }
    })
    assert(
      layout.top === 0 &&
        layout.fullWidth &&
        layout.fits &&
        layout.aligned &&
        Math.abs(layout.bottom - layout.height) < 1 &&
        Math.abs(layout.gap) < 1,
      JSON.stringify(layout),
    )
  }
  await page.click('#jointTab')
  await checkJointInput(page)
  await checkDock()
  assert((await page.locator('.viewport').boundingBox()).y < 1)
  await page.click('#viewBall')
  assert.equal(await page.locator('.axisKey[aria-pressed=true]').count(), 7)
  await page.locator('.point:first-child .editKey').click()
  await page.click('#dragPoint')
  assert(await page.isVisible('#scene .jointOverlay'))
  assert((await page.locator('.viewport').boundingBox()).y < 1)
  await page.click('#numericPoint')
  await page.click('#cancelPoint')
  await checkDock()
  await page.click('#dhOpen')
  await page.click('#applyDH')
  await page.waitForFunction(() =>
    document.querySelector('#dof').textContent.includes('3'),
  )
  await page.click('#play')
  await page.waitForFunction(
    () => +document.querySelector('#scrub').value > 0.05,
  )
  // Slow WebViews can already be at the end and have auto-opened the plots.
  await page.evaluate(() => {
    const play = document.querySelector('#play')
    if (play.classList.contains('playing')) play.click()
    if (document.querySelector('#analysis').hidden)
      document.querySelector('#curves').click()
  })
  await page.waitForSelector('#analysis')
  await page.click('#jointKeys button:nth-child(2)')
  const chart = page.locator('.graph canvas[role=slider]').first()
  await chart.scrollIntoViewIfNeeded()
  const [x, y] = await chart.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return [box.x + box.width * 0.5, box.y + box.height * 0.5].map((v) =>
      Math.round(v * devicePixelRatio),
    )
  })
  await shell('input tap ' + x + ' ' + y)
  await page.waitForFunction(
    () =>
      !document.querySelector('#play').classList.contains('playing') &&
      Number(document.querySelector('#scrub').value) < 0.8,
  )
  assert.equal(
    await page.locator('#j0').inputValue(),
    await page.locator('.plotTitle output').first().textContent(),
  )
  assert.match(await page.innerText('.motionPlot:last-child'), /缺少完整/)
  await page.click('#ikTab')
  await page.click('#copyPose')
  await page.click('#solve')
  await page.waitForFunction(() =>
    document.querySelector('#ikResult').textContent.includes('已达到目标'),
  )
  const height = await page.evaluate(() => innerHeight)
  await page.locator('#target0').click()
  await page.waitForFunction((h) => innerHeight < h - 80, height, {
    timeout: 10000,
  })
  await checkDock()
  await shell('input keyevent 4')
  await page.waitForFunction((h) => Math.abs(innerHeight - h) < 2, height)
  await page.click('#openSettings')
  await page.waitForFunction(
    () => !document.querySelector('#settingsPane').hidden,
  )
  await shell('settings put system user_rotation 1')
  await page.waitForFunction(() => innerWidth > innerHeight)
  for (const id of ['jointTab', 'ikTab', 'openSettings']) {
    await page.click('#' + id)
    await page.evaluate(() => {
      const s = document.querySelector('.workspaceScroll')
      s.scrollTop = s.scrollHeight
    })
    await checkDock()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Android portrait, native top inset, FK/IK, keyboard resize, landscape tabs and scrolling passed.',
  )
} finally {
  for (const [group, key, value] of [
    ['system', 'user_rotation', rotation],
    ['system', 'accelerometer_rotation', autoRotate],
    ['secure', 'show_ime_with_hard_keyboard', ime],
  ])
    await shell(
      value === 'null'
        ? 'settings delete ' + group + ' ' + key
        : 'settings put ' + group + ' ' + key + ' ' + value,
    )
  await Promise.all(devices.map((item) => item.close()))
}
