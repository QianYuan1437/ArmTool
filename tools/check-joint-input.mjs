import assert from 'node:assert/strict'

// Exercise the signed, three-decimal display through the real joint editor.
export async function checkJointInput(page) {
  const input = page.locator('#j0')
  await input.fill('-123.456')
  await input.press('Tab')
  assert.equal(await input.inputValue(), '-123.456')
  const fits = await input.evaluate((el) => {
    const css = getComputedStyle(el)
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = css.fontSize + ' ' + css.fontFamily
    const usable =
      el.clientWidth -
      parseFloat(css.paddingLeft) -
      parseFloat(css.paddingRight) -
      20
    return ctx.measureText(el.value).width <= usable
  })
  assert(fits, 'Joint angle must fit beside the number stepper')
  await page.click('#home')
}
