// Exercise the actual packaged Electron protocol, assets and renderer on both desktop runners.
import assert from 'node:assert/strict'
import path from 'node:path'
import { _electron } from 'playwright-core'

const app = await _electron.launch({
  executablePath: path.resolve(
    process.platform === 'win32'
      ? 'release/win-unpacked/ArmTool.exe'
      : 'release/linux-unpacked/armtool',
  ),
  args: [
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
  ],
  timeout: 60000,
})
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForFunction(
    () => document.querySelector('#dof')?.textContent.includes('7'),
    null,
    { timeout: 60000 },
  )
  assert.equal(await page.locator('#scene canvas').count(), 1)
  await page.selectOption('#model', 'sr3')
  await page.waitForFunction(() =>
    document.querySelector('#dof').textContent.includes('6'),
  )
  await page.click('#dhOpen')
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
  await page.selectOption('#theme', 'dark')
  await page.uncheck('#showGrid')
  await page.click('#closeSettings')
  await page.reload()
  await page.waitForFunction(() =>
    document.querySelector('#dof')?.textContent.includes('7'),
  )
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await page.locator('#showGrid').isChecked(), false)
  await page.click('#play')
  await page.waitForFunction(
    () => Number(document.querySelector('#scrub').value) > 0.1,
  )
  assert.deepEqual(errors, [])
} finally {
  await app.close()
}
