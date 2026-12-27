import { icon } from './icons'

// Paired foregrounds keep accent text and filled controls readable in both modes.
const accents = {
  blue: ['钴蓝', '#235bd6', '#91b6ff'],
  indigo: ['靛青', '#514ac9', '#b0adff'],
  violet: ['紫罗兰', '#7a38bf', '#d4a6ff'],
  rose: ['玫红', '#b12755', '#ff99bb'],
  gold: ['琥珀', '#905709', '#efbe6f'],
  green: ['松绿', '#24743f', '#80dba4'],
  teal: ['青碧', '#007567', '#61daca'],
  cyan: ['湖蓝', '#066e90', '#71d2f5'],
}
const hints = {
  cpu: '双精度计算，适用于所有模型。',
  'high-performance': '优先使用高性能 GPU，实际设备由系统分配。',
  'low-power': '优先使用低功耗 GPU，实际设备由系统分配。',
  htp: '需要支持 QNN HTP 的骁龙设备和驱动。',
}
const key = 'armtool.settings.v1'
function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(key)) || {}
  } catch {
    return {}
  }
}
function appearance({ theme, accent, backdrop, density }) {
  const dark =
    theme === 'dark' ||
    (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.backdrop = backdrop === 'neutral' ? backdrop : 'tinted'
  root.dataset.density = density === 'compact' ? density : 'normal'
  const colors = Object.hasOwn(accents, accent) ? accents[accent] : accents.blue
  root.style.setProperty('--seed', colors[dark ? 2 : 1])
  return dark
}
export function applySavedAppearance() {
  appearance(readSettings())
}
export function settings(view, invalidate, status) {
  const byId = (id) => document.getElementById(id)
  const stored = readSettings()
  const media = matchMedia('(prefers-color-scheme: dark)')
  let accent = Object.hasOwn(accents, stored.accent) ? stored.accent : 'blue'
  const groups = ['theme', 'backdrop', 'density']
  const toggles = ['showGrid', 'showTrail', 'showLog']
  const radios = [...document.querySelectorAll('#settingsPane [type=radio]')]
  const backend = byId('backend')
  for (const input of radios)
    if (input.value === stored[input.name]) input.checked = true
  for (const id of toggles)
    if (typeof stored[id] === 'boolean') byId(id).checked = stored[id]
  if (
    [...backend.options].some((o) => o.value === stored.backend && !o.disabled)
  )
    backend.value = stored.backend

  function apply() {
    const data = { accent, backend: backend.value }
    for (const id of toggles) data[id] = byId(id).checked
    for (const name of groups)
      data[name] = radios.find((r) => r.name === name && r.checked).value
    const dark = appearance(data)
    byId('accentName').textContent = accents[accent][0]
    byId('theme').style.setProperty('--light-preview', accents[accent][1])
    byId('theme').style.setProperty('--dark-preview', accents[accent][2])
    byId('backendHint').textContent = hints[data.backend]
    byId('deviceName').textContent =
      backend.selectedOptions[0].textContent.split(' · ')[0]
    byId('gridShortcut').setAttribute('aria-pressed', data.showGrid)
    document.querySelector('.logCard').hidden = !data.showLog
    document.querySelector('.studio').classList.toggle('hideLog', !data.showLog)
    window.ArmNative?.setDarkNavigation(dark)
    document.querySelector('meta[name=theme-color]').content = dark
      ? '#191f2a'
      : '#ffffff'
    for (const btn of byId('palette').children) {
      btn.setAttribute('aria-pressed', btn.dataset.accent === accent)
      btn.style.setProperty(
        '--swatch',
        accents[btn.dataset.accent][dark ? 2 : 1],
      )
    }
    if (view) {
      view.grid.visible = data.showGrid
      view.grid.material.uniforms.strength.value = dark ? 0.38 : 0.42
      view.showTrail = data.showTrail
      view.path.visible =
        data.showTrail && view.path.geometry.attributes.position?.count > 1
      view.render()
    }
    return data
  }
  function save() {
    const data = apply()
    try {
      localStorage.setItem(key, JSON.stringify(data))
    } catch {
      status('无法写入本机设置，本次更改仅在当前窗口生效', true)
    }
  }
  for (const [value, [label]] of Object.entries(accents)) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.dataset.accent = value
    btn.setAttribute('aria-label', label)
    btn.title = label
    btn.append(icon('check'))
    btn.onclick = () => {
      accent = value
      save()
    }
    byId('palette').append(btn)
  }
  byId('resetLook').onclick = () => {
    accent = 'blue'
    for (const r of radios) if (r.defaultChecked) r.checked = true
    save()
    status('已恢复默认外观')
  }
  byId('gridShortcut').onclick = () => byId('showGrid').click()
  for (const el of [backend, ...toggles.map(byId), ...radios])
    el.addEventListener('change', () => {
      if (el === backend) invalidate()
      save()
    })
  media.addEventListener('change', apply)
  apply()
}
