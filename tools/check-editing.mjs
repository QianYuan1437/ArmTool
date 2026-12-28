import assert from 'node:assert/strict'
export async function checkEditing(page) {
  const click = (id) => page.click('#' + id)
  const active = () => page.locator('.axisKey[aria-pressed=true]').count()
  const edit = () => page.click('.point:first-child .editKey')
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('armtool.points.v2.panda')).points,
    )
  const original = await page.inputValue('#j0')
  await click('viewBall')
  assert.equal(await active(), 7)
  assert.equal(await page.getAttribute('#viewBall', 'aria-pressed'), 'true')
  await page.locator('.axisKey').first().click()
  assert.equal(await active(), 1)
  assert.equal(await page.getAttribute('#viewBall', 'aria-pressed'), 'mixed')
  await edit()
  await click('dragPoint')
  await page.waitForFunction(
    () => document.querySelector('#scene').dataset.drag === 'true',
  )
  // Locate J1's filled marker from the actual overlay, at any DPI.
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  )
  const [x, y] = await page.locator('.jointOverlay').evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect()
    const pixels = el
      .getContext('2d')
      .getImageData(0, 0, el.width, el.height).data
    const swatch = document.createElement('canvas').getContext('2d')
    swatch.fillStyle = getComputedStyle(el).getPropertyValue('--seed')
    swatch.fillRect(0, 0, 1, 1)
    const rgb = swatch.getImageData(0, 0, 1, 1).data
    let count = 0,
      sx = 0,
      sy = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (
        pixels[i] === rgb[0] &&
        pixels[i + 1] === rgb[1] &&
        pixels[i + 2] === rgb[2] &&
        pixels[i + 3] === 255
      ) {
        sx += (i / 4) % el.width
        sy += Math.floor(i / 4 / el.width)
        count++
      }
    }
    if (!count) throw Error('J1 handle missing')
    return [
      x + ((sx / count) * width) / el.width,
      y + ((sy / count) * height) / el.height,
    ]
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 38, y + 9, { steps: 6 })
  await page.mouse.up()
  await page.waitForFunction(
    (v) => document.querySelector('#j0').value !== v,
    original,
    { timeout: 4000 },
  )
  const rough = await page.inputValue('#j0')
  await click('numericPoint')
  assert.equal(await page.inputValue('#j0'), rough)
  await page.fill('#j0', '12.5')
  await page.press('#j0', 'Tab')
  await click('savePoint')
  assert(Math.abs((await saved())[0][0] - (12.5 * Math.PI) / 180) < 1e-8)
  await click('undoPoint')
  assert.equal((await saved())[0][0], 0)
  await edit()
  await page.fill('#j0', '42')
  await click('cancelPoint')
  assert.equal((await saved())[0][0], 0)
  await page.locator('.axisKey').first().click()
  assert.equal(await active(), 0)
  await click('ikTab')
  await click('ikPoints')
  await edit()
  await click('dragPoint')
  assert.equal(await page.inputValue('#targetMode'), 'drag')
  await click('numericPoint')
  const z = +(await page.inputValue('#target2'))
  await page.fill('#target2', String(z - 10))
  await click('savePoint')
  await page.waitForSelector('#editPoint', { state: 'hidden' })
  assert(
    Math.abs(
      +(await page
        .locator('#xyz b')
        .last()
        .evaluate((e) => e.lastChild.textContent)) -
        (z - 10),
    ) < 0.1,
  )
  const valid = await saved()
  assert(valid[0].some((v, i) => Math.abs(v - valid[1][i]) > 0.001))
  await edit()
  await page.fill('#target0', '99999')
  await click('savePoint')
  await page.waitForFunction(() =>
    document.querySelector('#ikResult').value.includes('未收敛'),
  )
  assert(await page.isVisible('#editPoint'))
  assert.deepEqual(await saved(), valid)
  await click('cancelPoint')
  await click('undoPoint')
  await click('curves')
  await page.waitForSelector('#analysis')
  await click('nextStep')
  assert(+(await page.inputValue('#scrub')) > 0)
  await click('toggleLog')
  await click('clearLog')
  assert(
    await page.evaluate(() => {
      const card = document.querySelector('.logCard')
      return (
        card.scrollTop === 0 &&
        card.clientHeight >= card.scrollHeight - 1 &&
        Math.abs(
          document.querySelector('#toggleLog').getBoundingClientRect().top -
            card.getBoundingClientRect().top,
        ) <= 2
      )
    }),
  )
  await click('toggleLog')
  await page.selectOption('#targetPath', 'motion')
  await click('jointTab')
  await click('home')
  await checkMixedPath(page)
}

async function checkMixedPath(page) {
  // Return to point 1 by a straight line after the example joint move.
  await page.click('#addPoint')
  await page.click('#ikTab')
  await page.click('#ikPoints')
  const modes = page.locator('.segmentMode')
  assert.equal(await modes.count(), 2)
  await modes.last().selectOption('linear')
  assert.equal(await modes.first().inputValue(), 'joint')
  await page.click('#undoPoint')
  assert.equal(await modes.last().inputValue(), 'joint')
  await page.click('#redoPoint')
  assert.equal(await modes.last().inputValue(), 'linear')
  await page.selectOption('#rate', '4')
  await page.click('#play')
  await page.waitForSelector('#analysis')
  assert.equal(await page.inputValue('#scrub'), '1')
  const tcp = () =>
    page.evaluate(() =>
      Array.from(
        document.querySelectorAll('#xyz b'),
        (el) => +el.lastChild.textContent,
      ),
    )
  const end = await tcp()
  await page.locator('.point').nth(1).locator('button').first().click()
  assert.equal(await page.inputValue('#scrub'), '0.5')
  const start = await tcp()
  assert.notDeepEqual(start, end)
  await page.locator('#scrub').evaluate((el) => {
    el.value = 0.75
    el.dispatchEvent(new Event('input'))
  })
  await page.click('#jointKeys button:nth-child(2)')
  const midpoint = await tcp()
  for (let i = 0; i < 3; i++) {
    assert(Math.abs(midpoint[i] - (start[i] + end[i]) / 2) < 0.011)
    assert(
      Math.abs(midpoint[i] - +(await page.inputValue('#target' + i))) < 0.006,
    )
  }
  assert.equal(
    await page.locator('.segmentMode[aria-current=step]').inputValue(),
    'linear',
  )
  const chart = page.locator('#plots canvas[role=slider]').last()
  for (const index of [90, 89]) {
    if (index === 89) await chart.press('ArrowLeft')
    assert.equal(
      await page
        .locator('#plots canvas[aria-valuenow="' + index + '"]')
        .count(),
      4,
    )
    assert.equal(
      await page.inputValue('#j0'),
      await page
        .locator('.plotTitle output')
        .first()
        .evaluate((el) => el.value),
    )
    assert(Math.abs(+(await page.inputValue('#scrub')) - index / 120) < 1e-6)
  }
  await page.click('#nextStep')
  assert.deepEqual(await tcp(), midpoint)
  await modes.last().selectOption('joint')
  assert(await page.isHidden('#analysis'))
  assert(await page.isDisabled('#scrub'))
  await page.locator('.point:last-child button:last-child').click()
  await page.selectOption('#rate', '1')
  await page.selectOption('#targetPath', 'motion')
  await page.click('#jointTab')
  await page.click('#home')
}
