// Current Chromium draws the picker with the shared CSS. Older WebViews get the
// same menu in a dialog while the native field continues to own the value.
export function styleSelects() {
  if (CSS.supports('appearance', 'base-select')) return
  for (const select of document.querySelectorAll('select')) {
    select.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || select.disabled) return
      event.preventDefault()
      openPicker(select)
    })
    select.addEventListener('keydown', (event) => {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault()
        openPicker(select)
      }
    })
  }
}
function openPicker(select) {
  const dialog = document.createElement('dialog')
  dialog.className = 'fallbackPicker'
  dialog.setAttribute(
    'aria-label',
    select.getAttribute('aria-label') ||
      select.labels[0]?.firstChild?.textContent ||
      '选择',
  )
  for (const option of select.options) {
    const b = document.createElement('button')
    b.textContent = option.label
    b.disabled = option.disabled
    b.setAttribute('aria-pressed', option.selected)
    b.onclick = () => {
      select.value = option.value
      select.dispatchEvent(new Event('change', { bubbles: true }))
      dialog.close()
    }
    dialog.append(b)
  }
  dialog.onkeydown = (e) => {
    const buttons = [...dialog.querySelectorAll('button:enabled')]
    const delta = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (delta) {
      e.preventDefault()
      buttons[
        (buttons.indexOf(document.activeElement) + delta + buttons.length) %
          buttons.length
      ]?.focus()
    }
  }
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close()
  })
  dialog.onclose = () => {
    dialog.remove()
    select.focus()
  }
  document.body.append(dialog)
  dialog.showModal()
  dialog.querySelector('[aria-pressed=true]')?.focus()
}
