import { computeEfforts, iterationMotion } from './core/dynamics'
import { motionCharts } from './ui/charts'
import { version } from '../package.json'
import { addIcons, icon } from './ui/icons'
import './ui/workspace.css'
import { activity } from './ui/activity'
import { applySavedAppearance, settings } from './ui/settings'
import { styleSelects } from './ui/selects'
import { Matrix4, Euler } from 'three'
import { Kinematics } from './core/kinematics'
import { SOLVERS } from './core/solvers'
import { parseDH, demoDH, urdfTree, fromURDF, transform } from './core/models'
import { inverse, sampleMotion } from './core/motion'
import { samplePath } from './core/cartesian'
import { waypointHistory } from './core/waypoints'
import { batchFK } from './core/batch'
import { ArmView } from './ui/view'

applySavedAppearance()
addIcons()
const android = Boolean(window.ArmNative)
document.body.dataset.platform = android
  ? 'android'
  : window.armWindow
    ? 'desktop'
    : 'web'
const $ = (id) => document.getElementById(id),
  rad = Math.PI / 180
$('play').prepend(icon('pause'))
const names = { panda: 'Franka Emika Panda', sr3: 'ROKAE xMate SR3' }
let kin,
  q,
  path,
  custom,
  activeKey,
  track,
  playing = 0,
  view,
  activeTree,
  localFiles = [],
  modelId = 'panda',
  busy = false
const charts = motionCharts((index) => {
  if (track && !busy) {
    stop()
    seekIndex(index)
  }
})
const log = activity($('logList'), $('logFilter'), $('clearLog'), $('logEmpty'))
let noticeTimer
function status(text, warning = false, group = '') {
  log(text, warning, group)
  if (!warning || $('dhDialog').open) return
  $('notice').textContent = text
  $('notice').hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 4800)
}
$('toggleLog').onclick = () => {
  const panel = $('logPanel')
  panel.hidden = !panel.hidden
  $('toggleLog').setAttribute('aria-expanded', !panel.hidden)
  if (!panel.hidden) {
    $('logList').scrollTop = $('logList').scrollHeight
    panel.parentElement.scrollIntoView({ block: 'nearest' })
  }
}
const drafts = new Map()
let edit = null,
  armDrag = false,
  grabStart = 0
let workspace = 'fk'
let page = 'fk',
  solution = null
let targetVersion = 0,
  liveTimer,
  pendingLive = false,
  liveRunning = false
function cancelLive() {
  pendingLive = false
  targetVersion++
  clearTimeout(liveTimer)
  liveTimer = undefined
}
function stop() {
  cancelAnimationFrame(playing)
  playing = 0
  $('play').lastElementChild.textContent = '播放'
  $('play').classList.remove('playing')
}
function invalidate() {
  stop()
  const hadTrack = !!track
  $('points').querySelector('[aria-current]')?.removeAttribute('aria-current')
  track = null
  charts.reset()
  $('prevStep').disabled = true
  $('nextStep').disabled = false
  $('scrub').disabled = true
  $('scrub').value = 0
  progress(0, 0)
  $('scrub').setAttribute('aria-valuetext', '未生成轨迹')
  if (hadTrack) view?.setPath([])
}
async function task(fn) {
  if (busy) return
  busy = true
  cancelLive()
  $('openSettings').disabled = true
  stop()
  document.querySelector('.rail').inert = true
  document.querySelector('main').inert = true
  $('backend').disabled = true
  try {
    await fn()
  } catch (e) {
    status(e.message || String(e), true)
  } finally {
    busy = false
    $('openSettings').disabled = false
    document.querySelector('.rail').inert = false
    document.querySelector('main').inert = false
    $('backend').disabled = false
  }
}
try {
  view = new ArmView($('scene'))
} catch (e) {
  $('scene').textContent = '三维视图需要可用的 WebGL2 驱动。'
  status($('scene').textContent, true)
}
const tabs = { fk: $('jointTab'), ik: $('ikTab'), settings: $('openSettings') }
function tab(next) {
  if (page === next) return
  if (next !== 'settings' && next !== workspace) {
    if (edit) finishEdit(false)
    setDrag(false)
  }
  cancelLive()
  if (next === 'settings') stop()
  else {
    if (workspace !== next) invalidate()
    workspace = next
  }
  document.querySelector('.workspaceScroll').scrollTop = 0
  page = next
  document.querySelector('.studio').dataset.page = page
  $('jointPane').hidden = page !== 'fk'
  $('ikPane').hidden = page !== 'ik'
  $('settingsPane').hidden = page !== 'settings'
  for (const [key, button] of Object.entries(tabs)) {
    button.setAttribute('aria-selected', String(key === next))
    button.tabIndex = key === next ? 0 : -1
  }
  trajectoryMode()
  if (page === 'settings') updateWindowSize()
  syncTargetMode()
}
for (const [key, btn] of Object.entries(tabs)) {
  btn.tabIndex = key === 'fk' ? 0 : -1
  btn.onclick = () => tab(key)
  btn.onkeydown = (e) => {
    const keys = Object.keys(tabs),
      i = keys.indexOf(key),
      dest = {
        ArrowLeft: (i + 2) % 3,
        ArrowRight: (i + 1) % 3,
        Home: 0,
        End: 2,
      }[e.key]
    if (dest !== undefined) {
      e.preventDefault()
      tab(keys[dest])
      tabs[keys[dest]].focus()
    }
  }
}
async function updateWindowSize() {
  if (!window.armWindow) return
  try {
    const size = await window.armWindow.size()
    const presets = $('windowPresets')
    presets.replaceChildren()
    for (const [w, h] of [
      [960, 640],
      [1080, 720],
      [1280, 800],
      [1440, 900],
    ]) {
      if (w > size.maxWidth || h > size.maxHeight) continue
      const btn = document.createElement('button')
      btn.textContent = w + ' × ' + h
      btn.type = 'button'
      btn.setAttribute('aria-pressed', size.width === w && size.height === h)
      btn.onclick = () => {
        $('windowWidth').value = w
        $('windowHeight').value = h
        $('windowForm').requestSubmit()
      }
      presets.append(btn)
    }
    presets.hidden = !presets.childElementCount
    for (const [name, id] of [
      ['Width', 'windowWidth'],
      ['Height', 'windowHeight'],
    ]) {
      const el = $(id)
      el.min = size['min' + name]
      el.max = size['max' + name]
      el.value = size[name.toLowerCase()]
    }
  } catch (e) {
    status(e.message, true)
  }
}
if (window.armWindow) {
  const desktopTabs = Object.entries(tabs)
  desktopTabs.forEach(([key, button], i) => {
    button.title = button.textContent.trim() + ' (Ctrl+' + (i + 1) + ')'
    button.setAttribute('aria-keyshortcuts', 'Control+' + (i + 1))
  })
  document.addEventListener('keydown', (event) => {
    if (
      busy ||
      event.isComposing ||
      !event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      !/^[123]$/.test(event.key) ||
      document.querySelector('dialog[open]')
    )
      return
    const [key, button] = desktopTabs[Number(event.key) - 1]
    event.preventDefault()
    tab(key)
    button.focus()
  })
  function showMaximized(maximized) {
    const button = $('winMax')
    button
      .querySelector('path')
      .setAttribute(
        'd',
        maximized ? 'M3 5h8v8H3zM5 5V3h8v8h-2' : 'M3 3h10v10H3z',
      )
    button.title = maximized ? '还原窗口' : '最大化'
    button.setAttribute('aria-label', button.title)
  }
  window.armWindow.onMaximized(showMaximized)
  window.armWindow
    .size()
    .then((size) => {
      showMaximized(size.maximized)
      showPinned(size.pinned)
      $('minToTray').checked = size.minimizeToTray
      setMinimizeLabel()
    })
    .catch((error) => status(error.message, true))
  document.querySelector('.windowControls').hidden = false
  function showPinned(pinned) {
    $('winPin').setAttribute('aria-pressed', pinned)
    $('winPin').title = pinned ? '取消置顶' : '窗口置顶'
  }
  $('winPin').onclick = async () => {
    try {
      showPinned(await window.armWindow.togglePin())
    } catch (error) {
      status(error.message, true)
    }
  }
  $('checkUpdate').hidden = false
  $('checkUpdate').onclick = async () => {
    $('checkUpdate').disabled = true
    $('updateResult').value = '正在检查稳定版…'
    try {
      const { latest, available, cached } = await window.armWindow.checkUpdate()
      $('updateResult').value = available
        ? '发现新版本 v' + latest
        : cached
          ? '备用源记录的最新版本为 v' + latest
          : '已是最新版本'
    } catch {
      $('updateResult').value = '无法连接更新服务，可稍后重试或打开下载页。'
    } finally {
      $('checkUpdate').disabled = false
    }
  }
  function setMinimizeLabel() {
    const label = $('minToTray').checked ? '最小化到系统托盘' : '最小化'
    $('winMin').title = label
    $('winMin').setAttribute('aria-label', label)
  }
  $('trayPref').hidden = $('trayNow').hidden = false
  $('trayNow').onclick = () => window.armWindow.action('tray')
  $('minToTray').onchange = async () => {
    const toggle = $('minToTray')
    toggle.disabled = true
    try {
      await window.armWindow.trayPreference(toggle.checked)
    } catch (e) {
      toggle.checked = !toggle.checked
      status(e.message, true)
    } finally {
      toggle.disabled = false
      setMinimizeLabel()
    }
  }
  $('winMin').onclick = () => window.armWindow.action('minimize')
  $('winMax').onclick = () => window.armWindow.action('maximize')
  $('winClose').onclick = () => window.armWindow.action('close')
  $('windowCard').hidden = false
  $('windowForm').onsubmit = async (e) => {
    e.preventDefault()
    try {
      const size = await window.armWindow.resize(
        $('windowWidth').valueAsNumber,
        $('windowHeight').valueAsNumber,
      )
      status('窗口尺寸已保存 · ' + size.width + ' × ' + size.height)
      await updateWindowSize()
    } catch (err) {
      status(err.message, true)
    }
  }
}
const nativeWindow = window.armWindow || window.ArmNative
$('version').textContent = 'v' + version
$('releases').onclick = () => {
  if (nativeWindow) nativeWindow.action('releases')
  else
    window.open(
      'https://github.com/QianYuan1437/ArmTool/releases/latest',
      '_blank',
      'noopener,noreferrer',
    )
}
if (nativeWindow) {
  $('closeCard').hidden = false
  $('minimizeNow').onclick = () => nativeWindow.action('minimize')
  $('exitNow').onclick = () => nativeWindow.action('exit')
}
function forgetSolution() {
  solution = null
  $('ikResult').value = ''
  if (workspace === 'ik') invalidate()
}
const inputs = []
for (const [i, label] of [
  'X / mm',
  'Y / mm',
  'Z / mm',
  'Roll / °',
  'Pitch / °',
  'Yaw / °',
].entries()) {
  const el = document.createElement('label'),
    input = document.createElement('input')
  el.textContent = label
  input.type = 'number'
  input.step = 'any'
  input.id = 'target' + i
  el.append(input)
  $('target').append(el)
  inputs.push(input)
}
for (const s of SOLVERS) {
  const short = { LM: 'LM · 莱文贝格–马夸特', NR: 'NR · 牛顿伪逆法' }
  const option = new Option(short[s.id] || s.label, s.id)
  option.title = s.label
  $('solver').add(option)
}
$('solver').value = 'LM'
function poseToFields({ p, R }, playback = false) {
  const m = new Matrix4().set(
    ...R.slice(0, 3),
    0,
    ...R.slice(3, 6),
    0,
    ...R.slice(6, 9),
    0,
    0,
    0,
    0,
    1,
  )
  const e = new Euler().setFromRotationMatrix(m, 'ZYX')
  writeFields(p, e, false, playback)
  updateMarker()
}
function copyPose() {
  poseToFields(kin.fk(q))
}
function fixed(value, digits) {
  const text = value.toFixed(digits)
  return Number(text) === 0 ? (0).toFixed(digits) : text
}
function writeFields(p, e, dragging = false, playback = false) {
  ;[...p.map((x) => x * 1000), e.x / rad, e.y / rad, e.z / rad].forEach(
    (x, i) => (inputs[i].value = fixed(x, 5)),
  )
  if (playback) return
  forgetSolution()
  $('ikResult').value = ''
  if (dragging) targetVersion++
  else cancelLive()
}
function targetValues() {
  const v = inputs.map((el) => el.valueAsNumber)
  if (v.some((x) => !Number.isFinite(x))) return null
  return {
    p: v.slice(0, 3).map((x) => x / 1000),
    rpy: v.slice(3).map((x) => x * rad),
  }
}
function updateMarker() {
  const v = targetValues()
  if (v) view?.setTarget(v.p, v.rpy)
}
function waypointMode() {
  return workspace === 'fk' || $('targetPath').value === 'points'
}
function trajectoryMode() {
  const points = waypointMode()
  $('replay').hidden = workspace !== 'ik'
  $('points').hidden =
    $('pointActions').hidden =
    $('pointCount').hidden =
      !points
  $('ikPoints').hidden = points
  $('profile').parentElement.hidden =
    workspace === 'ik' && $('targetPath').value === 'iterations'
  $('durationLabel').textContent = points ? '每段时长 / s' : '回放时长 / s'
  $('trackName').textContent = points ? '路径点轨迹' : '目标轨迹'
}
$('ikPoints').onclick = () => {
  $('targetPath').value = 'points'
  $('targetPath').dispatchEvent(new Event('change'))
}
function syncTargetMode() {
  const mode = $('targetMode').value
  $('resample').hidden = mode !== 'random'
  $('dragOptions').hidden = mode !== 'drag'
  view?.targetMode(
    !$('ikPane').hidden && !!kin && !!targetValues(),
    mode === 'drag' ? $('dragMode').value : null,
  )
}
function sampleTarget() {
  poseToFields(kin.randomTarget().pose)
  status('已采样可达目标')
}
$('targetMode').onchange = () => {
  cancelLive()
  if (edit) {
    const targetMode = $('targetMode').value
    setDrag(targetMode === 'drag')
    $('targetMode').value = targetMode
  }
  if ($('targetMode').value === 'random') sampleTarget()
  syncTargetMode()
}
$('resample').onclick = sampleTarget
$('copyPose').onclick = () => {
  if (edit) setDrag(false)
  $('targetMode').value = 'manual'
  copyPose()
  syncTargetMode()
}
$('dragMode').onchange = syncTargetMode
$('liveSolve').onchange = cancelLive
for (const el of inputs)
  el.oninput = () => {
    cancelLive()
    forgetSolution()
    $('ikResult').value = ''
    if (edit && armDrag) setDrag(false)
    $('targetMode').value = 'manual'
    syncTargetMode()
    updateMarker()
  }
for (const id of ['solver', 'seedMode'])
  $(id).onchange = () => {
    cancelLive()
    forgetSolution()
    $('ikResult').value = ''
  }
if (view) {
  view.onTarget = (p, e) => {
    writeFields(p.toArray(), e, true)
    pendingLive = $('liveSolve').checked
    if (pendingLive && !liveTimer && !liveRunning)
      liveTimer = setTimeout(live, 32)
  }
} else {
  $('targetMode').querySelector('[value=drag]').disabled = true
  $('viewBall').hidden = true
}
async function live() {
  liveTimer = undefined
  if (
    liveRunning ||
    busy ||
    !$('liveSolve').checked ||
    $('ikPane').hidden ||
    $('targetMode').value !== 'drag'
  )
    return
  liveRunning = true
  pendingLive = false
  const version = targetVersion
  try {
    await solveTarget(version, true, true)
  } catch (e) {
    if (version === targetVersion) status(e.message, true)
  } finally {
    liveRunning = false
    if (
      pendingLive &&
      $('dragOptions').offsetParent &&
      $('liveSolve').checked &&
      !busy
    ) {
      clearTimeout(liveTimer)
      liveTimer = setTimeout(live, 65)
    }
  }
}
const coordFactor = (i) =>
  kin.spec.joint_types?.[i] === 'prismatic' ? 1000 : 1 / rad
function draw() {
  const f = kin.frames(q)
  view?.pose(f)
  f.ee.p.forEach(
    (n, i) => ($('xyz').children[i].lastChild.textContent = fixed(1000 * n, 2)),
  )
  for (let i = 0; i < q.length; i++) {
    const row = $('joints').children[i],
      value = fixed(q[i] * coordFactor(i), 3)
    const slider = row.querySelector('[type=range]')
    slider.value = value
    slider.style.setProperty(
      '--played',
      (100 * (q[i] - kin.lower[i])) / (kin.upper[i] - kin.lower[i]) + '%',
    )
    row.querySelector('[type=number]').value = value
  }
}
for (const axis of 'XYZ') {
  const b = document.createElement('b'),
    i = document.createElement('i')
  i.textContent = axis
  b.append(i, document.createTextNode('0'))
  $('xyz').append(b)
}
function setAxes(selection) {
  if (!view) return
  view.axisSelection = selection
  const ball = $('viewBall')
  ball.setAttribute(
    'aria-pressed',
    selection === null ? 'false' : selection === 'all' ? 'true' : 'mixed',
  )
  ball.title =
    (selection === null
      ? '显示全部关节坐标轴'
      : selection === 'all'
        ? '隐藏关节坐标轴'
        : '当前 J' + (selection + 1) + ' · 显示全部坐标轴') +
    ' · 拖动旋转视角 · 双击适配'
  ball.setAttribute('aria-label', ball.title)
  for (const [i, row] of Array.from($('joints').children).entries()) {
    row
      .querySelector('.axisKey')
      .setAttribute('aria-pressed', selection === 'all' || selection === i)
  }
  view.render()
}
function setDrag(active) {
  armDrag = !!(active && view)
  $('dragArm').setAttribute('aria-pressed', armDrag)
  $('dragPoint').setAttribute('aria-pressed', armDrag)
  $('numericPoint').setAttribute('aria-pressed', !armDrag)
  $('scene').dataset.drag = armDrag
  if (view) {
    view.dragArm = armDrag
    view.framesUI.cancel()
    if (armDrag && view.axisSelection == null) setAxes('all')
    else view.render()
  }
  if (!edit) return
  if (armDrag && matchMedia('(max-width:780px)').matches)
    document.querySelector('.workspaceScroll').scrollTop = 0
  $('editHelp').textContent = armDrag
    ? workspace === 'fk'
      ? '拖动连杆或 J 标记，点击关节名称可单独调整。'
      : '拖动连杆或末端手柄，微调后保存目标位姿。'
    : workspace === 'fk'
      ? '在关节位置栏输入数值或微调，然后保存。'
      : '输入末端位置和姿态，保存时自动求解。'
  if (workspace === 'ik') {
    cancelLive()
    $('targetMode').value = armDrag ? 'drag' : 'manual'
    if (armDrag) $('liveSolve').checked = true
    syncTargetMode()
  }
}
$('dragArm').disabled = $('dragPoint').disabled = !view
$('dragArm').onclick = () => setDrag(!armDrag)
$('dragPoint').onclick = () => setDrag(true)
$('numericPoint').onclick = () => setDrag(false)
if (view) {
  view.onAxes = () => setAxes(view.axisSelection === 'all' ? null : 'all')
  view.onGrab = (j) => {
    stop()
    cancelLive()
    grabStart = q[j]
  }
  view.onAdjust = (j, delta) => {
    if (busy || !armDrag) return
    const value = Math.min(
      kin.upper[j],
      Math.max(kin.lower[j], grabStart + delta),
    )
    if (value === q[j]) return
    q[j] = value
    invalidate()
    forgetSolution()
    if (workspace === 'ik') {
      copyPose()
      syncTargetMode()
    }
    draw()
  }
}
function buildJoints() {
  $('joints').replaceChildren()
  kin.spec.joint_names.forEach((name, i) => {
    const row = document.createElement('div')
    row.className = 'joint'
    const label = document.createElement('button')
    label.className = 'axisKey'
    label.disabled = !view
    label.setAttribute('aria-pressed', 'false')
    label.onclick = () => setAxes(view.axisSelection === i ? null : i)
    label.textContent = modelId === 'custom' ? name : '关节 ' + (i + 1)
    label.title = name + ' · 单独显示关节坐标轴'
    const unit = document.createElement('small')
    unit.textContent = kin.spec.joint_types?.[i] === 'prismatic' ? 'mm' : '°'
    const range = document.createElement('input'),
      num = document.createElement('input')
    range.type = 'range'
    num.type = 'number'
    num.id = 'j' + i
    num.onfocus = stop
    const factor = coordFactor(i)
    const digits = Math.max(
      8,
      ...[kin.lower[i], kin.upper[i]].map(
        (limit) => (limit * factor).toFixed(3).length,
      ),
    )
    num.style.setProperty('--joint-digits', digits + 'ch')
    for (const el of [range, num]) {
      el.min = kin.lower[i] * factor
      el.max = kin.upper[i] * factor
      el.step = 'any'
      el.setAttribute('aria-label', name + ' ' + unit.textContent)
      el.addEventListener(el === range ? 'input' : 'change', () => {
        invalidate()
        forgetSolution()
        const value = el.valueAsNumber
        if (Number.isFinite(value))
          q[i] = Math.min(kin.upper[i], Math.max(kin.lower[i], value / factor))
        draw()
      })
    }
    row.addEventListener('change', () =>
      status(
        name +
          ' → ' +
          (q[i] * coordFactor(i)).toFixed(2) +
          ' ' +
          unit.textContent,
      ),
    )
    const adjust = document.createElement('div')
    adjust.className = 'adjust'
    for (const step of [-1, 1]) {
      const btn = document.createElement('button')
      btn.append(icon(step > 0 ? 'plus' : 'minus'))
      btn.title =
        name + (step > 0 ? ' 增加' : ' 减少') + ' 1' + unit.textContent
      btn.setAttribute('aria-label', btn.title)
      btn.onclick = () => {
        num.value = q[i] * factor + step
        num.dispatchEvent(new Event('change', { bubbles: true }))
      }
      adjust.append(btn)
      if (step < 0) adjust.append(num, unit)
    }
    row.append(label, adjust, range)
    $('joints').append(row)
  })
}
function beginEdit(i) {
  if (edit || busy) return
  const original = q.slice()
  const point = path.points[i]
  cancelLive()
  invalidate()
  forgetSolution()
  edit = {
    index: i,
    original,
    axes: view?.axisSelection,
    drag: armDrag,
    target: inputs.map((el) => el.value),
    mode: $('targetMode').value,
    live: $('liveSolve').checked,
  }
  q = point.slice()
  if (workspace === 'ik') copyPose()
  $('editingName').textContent = '点 ' + String(i + 1).padStart(2, '0')
  $('editPoint').hidden = false
  $('model').disabled =
    $('tip').disabled =
    $('urdfOpen').disabled =
    $('dhOpen').disabled =
      true
  setDrag(false)
  draw()
  if (matchMedia('(max-width:780px)').matches)
    document.querySelector('.workspaceScroll').scrollTop = 0
}
function finishEdit(save) {
  if (!edit) return
  const draft = edit
  cancelLive()
  edit = null
  clearTimeout(noticeTimer)
  $('notice').hidden = true
  $('editPoint').hidden = true
  $('model').disabled =
    $('tip').disabled =
    $('urdfOpen').disabled =
    $('dhOpen').disabled =
      false
  setDrag(draft.drag)
  setAxes(draft.axes)
  $('liveSolve').checked = draft.live
  $('targetMode').value = save && workspace === 'ik' ? 'manual' : draft.mode
  if (!save) {
    q = draft.original
    inputs.forEach((el, i) => (el.value = draft.target[i]))
    updateMarker()
  }
  forgetSolution()
  syncTargetMode()
  draw()
  if (save) {
    const rows = path.points.slice()
    rows[draft.index] = q.slice()
    path.edit(rows)
    updatePoints('已更新路径点 ' + (draft.index + 1))
  }
}
$('cancelPoint').onclick = () => finishEdit(false)
$('savePoint').onclick = () =>
  task(async () => {
    if (!edit) return
    if (workspace === 'ik' && !(await solveTarget(targetVersion))) return
    finishEdit(true)
  })
function updatePoints(message) {
  if (modelId !== 'custom') {
    try {
      localStorage.setItem(
        'armtool.points.v2.' + modelId,
        JSON.stringify({ points: path.points, modes: path.modes }),
      )
    } catch {
      status('无法保存路径点，当前修改仅在本次会话有效', true)
    }
  }
  invalidate()
  drawPoints()
  status(message)
}
function restorePoints(direction) {
  const previous = path.points
  path[direction]()
  if (previous.length === path.points.length) {
    const index = path.points.findIndex((row, i) => row !== previous[i])
    if (index !== -1) {
      q = path.points[index].slice()
      forgetSolution()
      if (workspace === 'ik') copyPose()
      draw()
    }
  }
  updatePoints(direction === 'undo' ? '已撤销路径点编辑' : '已重做路径点编辑')
}
$('undoPoint').onclick = () => restorePoints('undo')
$('redoPoint').onclick = () => restorePoints('redo')
$('clearPoints').onclick = () => {
  path.edit([])
  updatePoints('已清空路径点，可撤销')
}
function drawPoints() {
  const { points } = path
  const scroll = $('points').scrollLeft
  $('undoPoint').disabled = !path.canUndo
  $('redoPoint').disabled = !path.canRedo
  $('clearPoints').disabled = !points.length
  $('addPoint').disabled = points.length >= 32
  $('pointCount').textContent = points.length + ' / 32'
  $('points').dataset.empty =
    points.length === 0 ? '记录至少两个路径点以生成轨迹' : ''
  $('points').replaceChildren()
  for (const [i, p] of points.entries()) {
    if (i > 0) {
      const select = document.createElement('select')
      select.className = 'segmentMode'
      select.title = `点 ${i} → ${i + 1} 的插值方式`
      select.setAttribute('aria-label', select.title)
      select.add(new Option('关节空间', 'joint'))
      select.add(new Option('笛卡尔直线', 'linear'))
      select.value = path.modes[i - 1]
      select.onchange = () => {
        const label = select.selectedOptions[0].textContent
        path.setMode(i - 1, select.value)
        updatePoints(`点 ${i} → ${i + 1} · ${label}插值`)
        $('points')
          .querySelectorAll('.segmentMode')
          [i - 1].focus({ preventScroll: true })
      }
      $('points').append(select)
    }
    const tag = document.createElement('div')
    tag.className = 'point'
    const go = document.createElement('button'),
      del = document.createElement('button')
    go.textContent = '点 ' + String(i + 1).padStart(2, '0')
    const change = document.createElement('button')
    change.className = 'editKey'
    change.title = '编辑路径点 ' + (i + 1)
    change.setAttribute('aria-label', change.title)
    change.append(icon('edit'))
    change.onclick = () => beginEdit(i)
    go.title = '查看此点的关节位姿'
    go.onclick = () => {
      if (track) {
        stop()
        seekIndex(
          Math.round((i * (track.samples.length - 1)) / (points.length - 1)),
        )
        return
      }
      invalidate()
      forgetSolution()
      q = p.slice()
      if (workspace === 'ik') copyPose()
      draw()
    }
    del.textContent = '×'
    del.setAttribute('aria-label', '删除点 ' + (i + 1))
    del.onclick = () => {
      path.edit(points.filter((_, index) => index !== i))
      updatePoints('已删除路径点 ' + (i + 1))
    }
    tag.append(go, change, del)
    $('points').append(tag)
  }
  $('points').scrollLeft = scroll
}
async function activate(s, id, files = [], tree = null, tip = null) {
  const next = new Kinematics(s),
    dir = names[id] ? './models/' + id + '/' : null
  // Each imported document owns its own tip drafts, even for identical joint counts.
  const key = id === 'custom' ? (tree?.links.get(tip) ?? s) : id
  const draft = drafts.get(key)
  const pose = draft?.q.slice() ?? next.home.slice()
  const missing = await view?.model(next, dir, files, next.frames(pose))
  if (kin)
    drafts.set(activeKey, { q, path, target: inputs.map((el) => el.value) })
  if (id === 'custom') {
    if (custom && custom.s !== s && (!tree || custom.tree !== tree)) {
      for (const k of drafts.keys()) if (typeof k !== 'string') drafts.delete(k)
    }
    custom = { s, tree, files, tip }
    $('model').querySelector('[value=custom]')?.remove()
    $('model').add(new Option(s.name, 'custom'))
  }
  activeKey = key
  kin = next
  q = pose
  modelId = id
  activeTree = tree
  localFiles = files
  $('model').value = id
  $('tipLabel').hidden = !tree || tree.tips.length < 2
  $('tip').replaceChildren(...(tree?.tips || []).map((t) => new Option(t, t)))
  if (tip) $('tip').value = tip
  $('robotName').textContent = names[id] || s.name
  $('dof').textContent = s.ndof + ' 自由度'
  $('solver').querySelector('[value=CCD]').disabled =
    s.joint_types?.includes('prismatic') || false
  if ($('solver').selectedOptions[0].disabled) $('solver').value = 'LM'
  let saved
  if (!draft && id !== 'custom') {
    try {
      saved = JSON.parse(
        localStorage.getItem('armtool.points.v2.' + id) ??
          localStorage.getItem('armtool.points.v1.' + id),
      )
    } catch {
      status('未能读取已保存的路径点', true)
    }
  }
  path = draft?.path ?? waypointHistory(kin, saved)
  invalidate()
  buildJoints()
  setDrag(false)
  setAxes(null)
  draw()
  $('targetMode').value = 'manual'
  copyPose()
  if (draft) {
    inputs.forEach((el, i) => (el.value = draft.target[i]))
    updateMarker()
  }
  syncTargetMode()
  drawPoints()
  $('ikResult').value = ''
  status(
    missing?.length
      ? '以下几何未载入，已叠加运动链：' + missing.join('、')
      : '已载入 ' + (names[id] || s.name) + ' · ' + s.ndof + ' 自由度',
    !!missing?.length,
  )
}
async function preset(id) {
  const res = await fetch('./models/' + id + '/robot.json')
  if (!res.ok) throw Error('无法读取机械臂模型')
  await activate(await res.json(), id)
}
$('model').onchange = () =>
  task(async () => {
    try {
      if ($('model').value === 'custom')
        await activate(
          custom.s,
          'custom',
          custom.files,
          custom.tree,
          custom.tip,
        )
      else await preset($('model').value)
    } finally {
      $('model').value = modelId
    }
  })
$('home').onclick = () => {
  invalidate()
  q = kin.home.slice()
  forgetSolution()
  draw()
  status('关节已复位')
}
for (const button of document.querySelectorAll('[data-camera]')) {
  button.disabled = !view
  button.onclick = () => view.fit(kin.frames(q), button.dataset.camera)
}
$('fit').disabled = $('gridShortcut').disabled = !view
$('fit').onclick = () => {
  if (view) {
    view.fit(kin.frames(q))
    status('视图已适配')
  }
}
$('dhText').value = demoDH
$('dhOpen').onclick = () => {
  $('dhError').value = ''
  $('dhDialog').showModal()
}
$('applyDH').onclick = async () => {
  try {
    const spec = parseDH($('dhText').value)
    $('dhDialog').close()
    await task(() => activate(spec, 'custom'))
  } catch (e) {
    $('dhError').value = e.message
    status(e.message, true)
  }
}
$('urdfOpen').onclick = () => {
  $('files').value = ''
  $('files').click()
}
$('files').onchange = () =>
  task(async () => {
    const files = Array.from($('files').files),
      xml = files.filter((f) => /\.(urdf|xml)$/i.test(f.name))
    if (xml.length !== 1)
      throw Error(
        '请选择一个 URDF 文件，可同时选择其 STL、DAE、OBJ 或 glTF 几何文件',
      )
    const tree = urdfTree(await xml[0].text())
    // A gripper may have multiple leaf links, including mimic joints.
    let firstError
    for (const tip of tree.tips) {
      let spec
      try {
        spec = fromURDF(tree, tip)
      } catch (e) {
        firstError ??= e
        continue
      }
      await activate(spec, 'custom', files, tree, tip)
      return
    }
    throw firstError || Error('没有可求解的串联链')
  })
$('tip').onchange = () =>
  task(async () => {
    const tip = $('tip').value
    try {
      await activate(
        fromURDF(activeTree, tip),
        'custom',
        localFiles,
        activeTree,
        tip,
      )
    } catch (e) {
      $('tip').value = activeTree.tips.find((t) =>
        kin.spec.name.endsWith(' / ' + t),
      )
      throw e
    }
  })
$('solve').onclick = () => task(() => solveTarget(targetVersion))
async function solveTarget(version, apply = true, liveMode = false) {
  const start = q.slice()
  if (!liveMode) forgetSolution()
  const values = targetValues()
  if (!values) throw Error('请完整输入六维目标位姿')
  const { p, rpy } = values,
    m = transform(p, rpy).elements
  const seed =
    $('seedMode').value === 'current'
      ? q
      : $('seedMode').value === 'home'
        ? kin.home
        : kin.sampleQ()
  const target = {
    p,
    R: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]],
  }

  await new Promise((r) => setTimeout(r, 20))
  const t = performance.now(),
    { best, device } = await inverse(
      kin,
      target,
      seed,
      $('solver').value,
      $('backend').value,
      true,
    )
  if (version !== targetVersion) return
  if (best.converged) {
    solution = {
      start,
      end: best.q.slice(),
      history: best.history.map((step) => step.q),
    }
    if (apply) {
      q = best.q.slice()
      draw()
    }
  }
  $('ikResult').value =
    (best.converged ? '已达到目标' : '未收敛，保留当前位姿') +
    ' · 位置误差 ' +
    (1000 * best.pos).toFixed(3) +
    ' mm · 角误差 ' +
    (best.rot / rad).toFixed(4) +
    '°'
  status(
    $('ikResult').value +
      ' · ' +
      device +
      ' · ' +
      (performance.now() - t).toFixed(1) +
      ' ms',
    !best.converged,
    liveMode ? 'live' : '',
  )
  return best.converged
}
$('addPoint').onclick = () =>
  task(async () => {
    if (path.points.length >= 32) return
    if (workspace === 'ik' && !(await solveTarget(targetVersion))) return
    path.edit([...path.points, q.slice()])
    updatePoints('已记录路径点 ' + path.points.length)
    $('points').scrollLeft = $('points').scrollWidth
  })
for (const id of ['duration', 'profile', 'targetPath'])
  $(id).onchange = () => {
    invalidate()
    trajectoryMode()
  }
if (!window.ArmNative) $('backend').querySelector('[value=htp]').disabled = true
async function compute() {
  if (track) return true
  if (
    !waypointMode() &&
    !solution &&
    !(await solveTarget(targetVersion, false))
  )
    return false
  const duration = $('duration').valueAsNumber
  if (!Number.isFinite(duration) || duration < 0.1 || duration > 60)
    throw Error('轨迹时长需在 0.1 至 60 秒之间')
  const t = performance.now()
  const linear =
    workspace === 'ik' && waypointMode() && path.modes.includes('linear')
  let motion
  if (page === 'ik' && $('targetPath').value === 'iterations') {
    motion = iterationMotion(solution.history, duration)
  } else if (linear) {
    status('正在计算笛卡尔直线段…')
    motion = await samplePath(
      kin,
      path.points,
      path.modes,
      duration,
      $('profile').value,
    )
  } else {
    motion = sampleMotion(
      waypointMode() ? path.points : [solution.start, solution.end],
      duration,
      $('profile').value,
    )
  }
  const { poses, device } = await batchFK(
    kin,
    motion.samples,
    // The path, CSV and live TCP must agree even on FP16 backends.
    linear ? 'cpu' : $('backend').value,
  )
  const efforts = await computeEfforts(kin, motion)
  track = { ...motion, poses, efforts }
  charts.load(track, kin.spec)
  view?.setPath(poses)
  $('scrub').disabled = false
  $('scrub').step = 'any'
  seekIndex(0)
  status(
    device +
      ' · ' +
      poses.length +
      ' 个轨迹样本 · ' +
      (performance.now() - t).toFixed(1) +
      ' ms',
  )
  return true
}
function progress(time, total) {
  const digits = track ? 3 : 2
  $('time').value = time.toFixed(digits) + ' / ' + total.toFixed(digits) + ' s'
  $('scrub').style.setProperty(
    '--played',
    (total ? (100 * time) / total : 0) + '%',
  )
  $('scrub').setAttribute(
    'aria-valuetext',
    time.toFixed(digits) + ' 秒，共 ' + total.toFixed(digits) + ' 秒',
  )
}
function seekIndex(index) {
  const last = track.samples.length - 1
  const i = Math.min(last, Math.max(0, index))
  if (workspace === 'fk' && (solution || $('ikResult').value)) forgetSolution()
  if (track.index !== i) {
    track.index = i
    view?.seekPath(i)
    q = track.samples[i].slice()
    if (workspace === 'ik' && waypointMode()) {
      const steps = last / (path.points.length - 1)
      const current =
        $('points').children[2 * Math.floor(i / steps) + (i % steps ? 1 : 0)]
      if (!current.hasAttribute('aria-current')) {
        $('points')
          .querySelector('[aria-current]')
          ?.removeAttribute('aria-current')
        current.setAttribute('aria-current', 'step')
        const strip = $('points')
        const bounds = strip.getBoundingClientRect()
        const item = current.getBoundingClientRect()
        if (item.left < bounds.left || item.right > bounds.right)
          strip.scrollLeft +=
            item.left - bounds.left - (bounds.width - item.width) / 2
      }
      solution = null
      $('ikResult').value = ''
      poseToFields(kin.fk(q), true)
    }
    draw()
  }
  $('prevStep').disabled = i === 0
  $('nextStep').disabled = i === last
  $('scrub').value = i / last
  progress(track.times[i], track.times[last])
  charts.update()
}
$('scrub').oninput = () => {
  stop()
  if (track)
    seekIndex(Math.round(Number($('scrub').value) * (track.samples.length - 1)))
}
$('scrub').onkeydown = (e) => {
  if (!track) return
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[
    e.key
  ]
  if (step) {
    e.preventDefault()
    stop()
    seekIndex(track.index + step)
  }
}
for (const [id, delta] of [
  ['prevStep', -1],
  ['nextStep', 1],
]) {
  $(id).onclick = () =>
    task(async () => {
      if (await compute()) {
        seekIndex(track.index + delta)
        if (track.index === track.samples.length - 1) charts.show()
      }
    })
}
$('curves').onclick = () => {
  if (track) charts.toggle()
  else
    task(async () => {
      if (await compute()) charts.show()
    })
}
function togglePlayback() {
  if (playing) {
    status('暂停 · ' + $('time').value)
    stop()
    return
  }
  task(async () => {
    if (!(await compute())) return
    const total = track.times.at(-1),
      last = track.samples.length - 1
    if (track.index === last) seekIndex(0)
    let elapsed = track.times[track.index],
      previous = performance.now()
    $('play').lastElementChild.textContent = '暂停'
    $('play').classList.add('playing')
    status('播放' + $('trackName').textContent)
    const tick = (now) => {
      elapsed += (Math.max(0, now - previous) * Number($('rate').value)) / 1000
      previous = Math.max(previous, now)
      // Only expose the final sample once its actual timestamp is reached.
      const index =
        elapsed >= total
          ? last
          : Math.min(last - 1, Math.floor((elapsed / total) * last + 1e-10))
      if (index !== track.index) seekIndex(index)
      if (index < last) playing = requestAnimationFrame(tick)
      else {
        stop()
        charts.show()
        status('播放完成 · ' + total.toFixed(2) + ' s')
      }
    }
    playing = requestAnimationFrame(tick)
  })
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) stop()
})
$('play').onclick = togglePlayback
$('csv').onclick = () =>
  task(async () => {
    if (!(await compute())) return
    const header = [
      'time_s',
      ...q.map(
        (_, i) =>
          'q' +
          (i + 1) +
          (kin.spec.joint_types?.[i] === 'prismatic' ? '_m' : '_rad'),
      ),
      'x_m',
      'y_m',
      'z_m',
      ...Array.from({ length: 9 }, (_, i) => 'R' + Math.floor(i / 3) + (i % 3)),
    ]
    const rows = track.samples.map((v, i) =>
      [track.times[i], ...v, ...track.poses[i].p, ...track.poses[i].R].join(
        ',',
      ),
    )
    const csv = [header.join(','), ...rows].join('\r\n')
    status('已生成 CSV · ' + track.samples.length + ' 个样本')
    if (window.ArmNative) {
      ArmNative.saveCsv(csv)
      return
    }
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })),
      a = document.createElement('a')
    a.href = url
    a.download = 'armtool-trajectory.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  })
$('settingsPane').addEventListener('change', (e) => {
  const el = e.target
  if (el.type === 'radio')
    status('设置 · ' + el.parentElement.textContent.trim())
  if (el.tagName === 'SELECT' || el.type === 'checkbox')
    status(
      '设置 · ' +
        (el.labels?.[0]?.firstChild?.textContent?.trim() ||
          el.labels?.[0]?.textContent?.trim() ||
          el.id) +
        ' · ' +
        (el.type === 'checkbox'
          ? el.checked
            ? '开启'
            : '关闭'
          : el.selectedOptions[0].textContent),
    )
})
settings(
  view,
  () => {
    cancelLive()
    forgetSolution()
    invalidate()
  },
  status,
)
styleSelects()
$('siteNav').hidden = !/\/studio\/(index\.html)?$/.test(location.pathname)
task(() => preset('panda'))
