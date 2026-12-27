import assert from 'node:assert/strict'

export async function checkWorkbench(page) {
  const selectRobot = async (id, dof) => {
    await page.selectOption('#model', id)
    await page.waitForFunction(
      (n) => document.querySelector('#joints').childElementCount === n,
      dof,
    )
  }
  await page.click('.joint:first-child .adjust button:last-child')
  assert.equal(await page.inputValue('#j0'), '1.000')
  await page.click('.joint:first-child .adjust button:first-child')
  assert.equal(await page.inputValue('#j0'), '0.000')
  for (const angle of ['top', 'side', 'front', 'iso'])
    await page.click('[data-camera=' + angle + ']')
  await page.click('#gridShortcut')
  assert.equal(await page.isChecked('#showGrid'), false)
  await page.click('#gridShortcut')
  await page.fill('#j0', '-42')
  await page.press('#j0', 'Tab')
  await page.click('#addPoint')
  await selectRobot('sr3', 6)
  assert.equal(await page.locator('.point').count(), 2)
  await selectRobot('panda', 7)
  assert.equal(
    await page.locator('.point').count(),
    3,
    'Panda path lost on switch',
  )
  assert.equal(await page.inputValue('#j0'), '-42.000')
  await page.reload()
  await page.waitForSelector('#j0')
  assert.equal(await page.locator('.point').count(), 3)
  await page.click('.point:last-child button:first-child')
  assert.equal(await page.inputValue('#j0'), '-42.000')
  await page.click('.point:last-child button:last-child')
  await page.click('#undoPoint')
  assert.equal(await page.locator('.point').count(), 3)
  await page.click('#redoPoint')
  await page.click('#clearPoints')
  assert.equal(await page.locator('.point').count(), 0)
  await page.click('#undoPoint')
  assert.equal(await page.locator('.point').count(), 2)
  await page.click('#play')
  await page.waitForFunction(() => +document.querySelector('#scrub').value > 0)
  await page.click('#openSettings')
  await page.click('[data-mode=dark]')
  await page.click('[data-accent=teal]')
  await page.getByText('紧凑', { exact: true }).click()
  await page.click('#resetLook')
  assert.equal(await page.isChecked('[name=theme][value=system]'), true)
  assert.equal(await page.getAttribute('html', 'data-density'), 'normal')
  assert.equal(
    await page.getAttribute('[data-accent=blue]', 'aria-pressed'),
    'true',
  )
  await page.uncheck('#showLog')
  assert.equal(await page.isVisible('.logCard'), false)
  await page.check('#showLog')
  await page.click('#jointTab')
  assert.equal(await page.isVisible('.logCard'), true)
  assert.equal(await page.isVisible('#logPanel'), false)
  await page.click('#toggleLog')
  assert.equal(await page.isVisible('#logPanel'), true)
  await page.click('#toggleLog')
  assert.equal(await page.isDisabled('#scrub'), false)
  const saved = await page.inputValue('#scrub')
  assert.ok(Number(saved) > 0)
  await page.waitForTimeout(120)
  assert.equal(await page.inputValue('#scrub'), saved)
  await page.click('#home')
  assert.equal(await page.isDisabled('#scrub'), true)
  await page.click('#ikTab')
  await page.click('#copyPose')
  await page.click('#solve')
  await page.waitForFunction(() =>
    document.querySelector('#ikResult').value.includes('已达到目标'),
  )
  await page.click('#jointTab')
  await page.fill('#j0', '30')
  await page.press('#j0', 'Tab')
  await page.click('#ikTab')
  assert.equal(await page.innerText('#ikResult'), '')
  await page.click('#jointTab')
  await page.click('#home')
}
