const accents = {
  gold: ['浅金', '#a47c16'],
  indigo: ['靛紫', '#5b5bd6'],
  blue: ['海蓝', '#2563eb'],
  cyan: ['湖青', '#0891b2'],
  teal: ['青绿', '#0d9488'],
  green: ['翠绿', '#16a34a'],
  rose: ['珊瑚', '#e11d48'],
  violet: ['紫罗兰', '#9333ea'],
}
const key = 'armtool.settings.v1'
function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(key)) || {}
  } catch {
    return {}
  }
}
function appearance(theme, accent, backdrop) {
  const dark =
    theme === 'dark' ||
    (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.backdrop = backdrop
  root.style.setProperty('--seed', accents[accent]?.[1] || accents.gold[1])
  return dark
}
export function applySavedAppearance() {
  const data = readSettings()
  appearance(
    data.theme || 'system',
    data.accent || 'gold',
    data.backdrop || 'tinted',
  )
}
export function settings(view, invalidate) {
  const byId = (id) => document.getElementById(id)
  const stored = readSettings()
  const ids = [
    'theme',
    'backdrop',
    'backend',
    'showGrid',
    'showTrail',
    'showLog',
  ]
  const media = matchMedia('(prefers-color-scheme: dark)')
  let accent = Object.hasOwn(accents, stored.accent) ? stored.accent : 'gold'
  for (const id of ids) {
    const el = byId(id)
    if (el.type === 'checkbox') {
      if (typeof stored[id] === 'boolean') el.checked = stored[id]
    } else if (
      [...el.options].some((o) => o.value === stored[id] && !o.disabled)
    )
      el.value = stored[id]
  }
  const apply = () => {
    const dark = appearance(byId('theme').value, accent, byId('backdrop').value)
    document.querySelector('.logCard').hidden = !byId('showLog').checked
    document
      .querySelector('.studio')
      .classList.toggle('hideLog', !byId('showLog').checked)
    window.ArmNative?.setDarkNavigation(dark)
    document.querySelector('meta[name=theme-color]').content = dark
      ? '#1b1b24'
      : '#f7f7fb'
    for (const btn of byId('palette').children)
      btn.setAttribute('aria-pressed', btn.dataset.accent === accent)
    if (view) {
      view.grid.visible = byId('showGrid').checked
      view.path.visible = byId('showTrail').checked
      view.scene.background.set(dark ? 0x252831 : 0xeaeef0)
      if (byId('backdrop').value === 'tinted')
        view.scene.background.lerp(
          view.tintColor.set(accents[accent][1]),
          dark ? 0.045 : 0.06,
        )
      view.render()
    }
  }
  const save = () => {
    apply()
    const data = { accent }
    for (const id of ids) {
      const el = byId(id)
      data[id] = el.type === 'checkbox' ? el.checked : el.value
    }
    try {
      localStorage.setItem(key, JSON.stringify(data))
    } catch {}
  }
  for (const [value, [label, color]] of Object.entries(accents)) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.dataset.accent = value
    btn.style.setProperty('--swatch', color)
    btn.setAttribute('aria-label', label)
    btn.title = label
    btn.onclick = () => {
      accent = value
      save()
    }
    byId('palette').append(btn)
  }
  for (const id of ids)
    byId(id).addEventListener('change', () => {
      if (id === 'backend') invalidate()
      save()
    })
  media.addEventListener('change', apply)
  apply()
}
