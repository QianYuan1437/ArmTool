import './ui/style.css'
import './ui/workspace.css'
import { activity } from './ui/activity'
import { settings } from './ui/settings'
import { styleSelects } from './ui/selects'
import { Matrix4, Euler } from 'three'
import { Kinematics } from './core/kinematics'
import { SOLVERS } from './core/solvers'
import { parseDH, demoDH, urdfTree, fromURDF, transform } from './core/models'
import { inverse, sampleMotion } from './core/motion'
import { batchFK } from './core/batch'
import { ArmView } from './ui/view'

const android = Boolean(window.ArmNative)
document.body.dataset.platform = android
  ? 'android'
  : window.armWindow
    ? 'desktop'
    : 'web'
const rail = document.querySelector('.rail')
rail.setAttribute('aria-orientation', android ? 'horizontal' : 'vertical')
const $ = (id) => document.getElementById(id),
  rad = Math.PI / 180
const names = { panda: 'Franka Emika Panda', sr3: 'ROKAE xMate SR3' }
let kin,
  q,
  points = [],
  track,
  playing = 0,
  view,
  activeTree,
  localFiles = [],
  modelId = 'panda',
  busy = false
const status = activity(
  $('logList'),
  $('logFilter'),
  $('clearLog'),
  $('logEmpty'),
)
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
  $('play').textContent = '播放'
  $('targetPlay').textContent = '播放目标轨迹'
}
function invalidate() {
  stop()
  track = null
  $('scrub').disabled = true
  $('scrub').value = 0
  progress(0, 0)
  $('scrub').setAttribute('aria-valuetext', '未生成轨迹')
  view?.setPath([])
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
  cancelLive()
  invalidate()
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
  $('points').hidden = $('addPoint').hidden = page !== 'fk'
  $('profile').parentElement.hidden =
    page === 'ik' && $('targetPath').value === 'iterations'
  $('durationLabel').textContent =
    page === 'ik' ? '回放时长 / s' : '每段时长 / s'
  $('trackName').textContent = page === 'ik' ? '目标轨迹' : '路径点轨迹'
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
        [android ? 'ArrowLeft' : 'ArrowUp']: (i + 2) % 3,
        [android ? 'ArrowRight' : 'ArrowDown']: (i + 1) % 3,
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
    $('closeBehavior').value = size.closeBehavior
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
    button.textContent = maximized ? '❐' : '□'
    button.title = maximized ? '还原窗口' : '最大化'
    button.setAttribute('aria-label', button.title)
  }
  window.armWindow.onMaximized(showMaximized)
  window.armWindow
    .size()
    .then((size) => showMaximized(size.maximized))
    .catch((error) => status(error.message, true))
  document.querySelector('.windowGrip').hidden = false
  document.querySelector('.windowControls').hidden = false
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
if (nativeWindow) {
  $('closeCard').hidden = false
  if (window.ArmNative) {
    $('closeLabel').textContent = '按系统返回键时'
    $('closeBehavior').value = ArmNative.getCloseBehavior()
  }
  $('closeBehavior').onchange = async () => {
    try {
      await nativeWindow.setCloseBehavior($('closeBehavior').value)
    } catch (error) {
      status(error.message, true)
      await updateWindowSize()
    }
  }
  $('minimizeNow').onclick = () => nativeWindow.action('minimize')
  $('exitNow').onclick = () => nativeWindow.action('exit')
}
function forgetSolution() {
  solution = null
  if (page === 'ik') invalidate()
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
for (const s of SOLVERS) $('solver').add(new Option(s.label, s.id))
$('solver').value = 'LM'
function poseToFields({ p, R }) {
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
  writeFields(p, e)
  updateMarker()
}
function copyPose() {
  poseToFields(kin.fk(q))
}
function writeFields(p, e, dragging = false) {
  ;[...p.map((x) => x * 1000), e.x / rad, e.y / rad, e.z / rad].forEach(
    (x, i) => (inputs[i].value = x.toFixed(5)),
  )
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
function syncTargetMode() {
  const mode = $('targetMode').value
  $('resample').hidden = mode !== 'random'
  $('dragOptions').hidden = mode !== 'drag'
  view?.targetMode(
    !$('ikPane').hidden && !!kin,
    mode === 'drag' ? $('dragMode').value : null,
  )
}
function sampleTarget() {
  poseToFields(kin.randomTarget().pose)
  status('已采样可达目标')
}
$('targetMode').onchange = () => {
  cancelLive()
  if ($('targetMode').value === 'random') sampleTarget()
  syncTargetMode()
}
$('resample').onclick = sampleTarget
$('copyPose').onclick = () => {
  $('targetMode').value = 'manual'
  syncTargetMode()
  copyPose()
}
$('dragMode').onchange = syncTargetMode
$('liveSolve').onchange = cancelLive
for (const el of inputs)
  el.oninput = () => {
    cancelLive()
    forgetSolution()
    $('ikResult').value = ''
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
    (n, i) =>
      ($('xyz').children[i].lastChild.textContent = (1000 * n).toFixed(2)),
  )
  for (let i = 0; i < q.length; i++) {
    const row = $('joints').children[i],
      value = (q[i] * coordFactor(i)).toFixed(3)
    row.querySelector('[type=range]').value = value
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
function buildJoints() {
  $('joints').replaceChildren()
  kin.spec.joint_names.forEach((name, i) => {
    const row = document.createElement('div')
    row.className = 'joint'
    const label = document.createElement('label')
    label.textContent = name
    label.htmlFor = 'j' + i
    const unit = document.createElement('small')
    unit.textContent = kin.spec.joint_types?.[i] === 'prismatic' ? 'mm' : '°'
    const range = document.createElement('input'),
      num = document.createElement('input')
    range.type = 'range'
    num.type = 'number'
    num.id = 'j' + i
    for (const el of [range, num]) {
      const factor = coordFactor(i)
      el.min = kin.lower[i] * factor
      el.max = kin.upper[i] * factor
      el.step = 'any'
      el.setAttribute('aria-label', name + ' ' + unit.textContent)
      el.addEventListener(el === range ? 'input' : 'change', () => {
        stop()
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
    row.append(label, num, unit, range)
    $('joints').append(row)
  })
}
function drawPoints() {
  $('points').replaceChildren()
  for (const [i, p] of points.entries()) {
    const tag = document.createElement('div')
    tag.className = 'point'
    const go = document.createElement('button'),
      del = document.createElement('button')
    go.textContent = '点 ' + String(i + 1).padStart(2, '0')
    go.title = '查看此点的关节位姿'
    go.onclick = () => {
      stop()
      forgetSolution()
      q = p.slice()
      draw()
    }
    del.textContent = '×'
    del.setAttribute('aria-label', '删除点 ' + (i + 1))
    del.onclick = () => {
      points.splice(i, 1)
      status('已删除路径点 ' + (i + 1))
      invalidate()
      drawPoints()
    }
    tag.append(go, del)
    $('points').append(tag)
  }
}
async function activate(s, id, files = [], tree = null, tip = null) {
  const next = new Kinematics(s),
    dir = names[id] ? './models/' + id + '/' : null
  const missing = await view?.model(next, dir, files, next.frames(next.home))
  kin = next
  q = kin.home.slice()
  modelId = id
  activeTree = tree
  localFiles = files
  const custom = Array.from($('model').options).find(
    (o) => o.value === 'custom',
  )
  custom?.remove()
  if (id === 'custom') $('model').add(new Option(s.name, 'custom'))
  $('model').value = id
  $('tipLabel').hidden = !tree || tree.tips.length < 2
  $('tip').replaceChildren(...(tree?.tips || []).map((t) => new Option(t, t)))
  if (tip) $('tip').value = tip
  $('robotName').textContent = names[id] || s.name
  $('dof').textContent = s.ndof + ' 自由度'
  $('solver').querySelector('[value=CCD]').disabled =
    s.joint_types?.includes('prismatic') || false
  if ($('solver').selectedOptions[0].disabled) $('solver').value = 'LM'
  points = [
    q.slice(),
    q.map((a, i) => a + 0.12 * (i % 2 ? kin.lower[i] - a : kin.upper[i] - a)),
  ]
  invalidate()
  buildJoints()
  draw()
  $('targetMode').value = 'manual'
  copyPose()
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
      await preset($('model').value)
    } finally {
      $('model').value = modelId
    }
  })
$('home').onclick = () => {
  stop()
  q = kin.home.slice()
  forgetSolution()
  draw()
  status('关节已复位')
}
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
$('addPoint').onclick = () => {
  if (points.length >= 32) return status('最多 32 个路径点', true)
  points.push(q.slice())
  status('已记录路径点 ' + points.length)
  invalidate()
  drawPoints()
}
for (const id of ['duration', 'profile', 'targetPath'])
  $(id).onchange = () => {
    invalidate()
    $('profile').parentElement.hidden =
      page === 'ik' && $('targetPath').value === 'iterations'
  }
if (!window.ArmNative) $('backend').querySelector('[value=htp]').disabled = true
async function compute() {
  if (track) return true
  if (page === 'ik' && !solution && !(await solveTarget(targetVersion, false)))
    return false
  const duration = $('duration').valueAsNumber
  if (!Number.isFinite(duration) || duration < 0.1 || duration > 60)
    throw Error('轨迹时长需在 0.1 至 60 秒之间')
  const t = performance.now()
  let motion
  if (page === 'ik' && $('targetPath').value === 'iterations') {
    const history = solution.history
    const samples = history.length === 1 ? [history[0], history[0]] : history
    motion = {
      samples,
      times: samples.map((_, i) => (duration * i) / (samples.length - 1)),
    }
  } else {
    motion = sampleMotion(
      page === 'ik' ? [solution.start, solution.end] : points,
      duration,
      $('profile').value,
    )
  }
  const { poses, device } = await batchFK(
    kin,
    motion.samples,
    $('backend').value,
  )
  track = { ...motion, poses }
  view?.setPath(poses)
  $('scrub').disabled = false
  $('scrub').step = 1 / (motion.samples.length - 1)
  progress(0, motion.times.at(-1))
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
  $('time').value = time.toFixed(2) + ' / ' + total.toFixed(2) + ' s'
  $('scrub').style.setProperty(
    '--played',
    (total ? (100 * time) / total : 0) + '%',
  )
  $('scrub').setAttribute(
    'aria-valuetext',
    time.toFixed(2) + ' 秒，共 ' + total.toFixed(2) + ' 秒',
  )
}
function seek(fraction) {
  const i = Math.min(
    track.samples.length - 1,
    Math.max(0, Math.round(fraction * (track.samples.length - 1))),
  )
  if (page === 'fk') solution = null
  q = track.samples[i].slice()
  draw()
  $('scrub').value = fraction
  progress(track.times[i], track.times.at(-1))
}
$('scrub').oninput = () => {
  stop()
  if (track) seek(Number($('scrub').value))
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
      f = Number($('scrub').value)
    const start = performance.now() - (f >= 0.999 ? 0 : f) * total * 1000
    $('play').textContent = $('targetPlay').textContent = '暂停'
    status('播放' + $('trackName').textContent)
    const tick = (now) => {
      const fraction = Math.min(1, (now - start) / (total * 1000))
      seek(fraction)
      if (fraction < 1) playing = requestAnimationFrame(tick)
      else {
        stop()
        status('播放完成 · ' + total.toFixed(2) + ' s')
      }
    }
    playing = requestAnimationFrame(tick)
  })
}
$('play').onclick = $('targetPlay').onclick = togglePlayback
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
    status('导出 CSV · ' + track.samples.length + ' 个样本')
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
settings(view, () => {
  cancelLive()
  invalidate()
})
styleSelects()
$('siteNav').hidden = !/\/studio\/(index\.html)?$/.test(location.pathname)
task(() => preset('panda'))
