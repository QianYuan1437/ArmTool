import './ui/style.css'
import { settings } from './ui/settings'
import { styleSelects } from './ui/selects'
import { Matrix4, Euler } from 'three'
import { Kinematics } from './core/kinematics'
import { SOLVERS } from './core/solvers'
import { parseDH, demoDH, urdfTree, fromURDF, transform } from './core/models'
import { inverse, sampleMotion } from './core/motion'
import { batchFK } from './core/batch'
import { ArmView } from './ui/view'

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
const status = (msg, error = false) => {
  $('status').textContent = msg
  $('status').classList.toggle('error', error)
}
let targetVersion = 0,
  liveTimer,
  liveRunning = false
function cancelLive() {
  targetVersion++
  clearTimeout(liveTimer)
  liveTimer = undefined
}
function stop() {
  cancelAnimationFrame(playing)
  playing = 0
  $('play').textContent = '▶ 仿真'
}
function invalidate() {
  stop()
  track = null
  $('scrub').disabled = true
  $('scrub').value = 0
  $('time').value = '0.00 s'
  view?.setPath([])
}
async function task(fn) {
  if (busy) return
  busy = true
  cancelLive()
  $('openSettings').disabled = true
  stop()
  document.querySelector('main').inert = true
  $('backend').disabled = true
  try {
    await fn()
  } catch (e) {
    status(e.message || String(e), true)
  } finally {
    busy = false
    $('openSettings').disabled = false
    document.querySelector('main').inert = false
    $('backend').disabled = false
  }
}
try {
  view = new ArmView($('scene'))
} catch (e) {
  $('scene').textContent = '三维视图需要可用的 WebGL2 驱动。'
}
function tab(ik) {
  cancelLive()
  $('jointPane').hidden = ik
  $('ikPane').hidden = !ik
  $('jointTab').setAttribute('aria-pressed', String(!ik))
  $('ikTab').setAttribute('aria-pressed', String(ik))
  syncTargetMode()
}
$('jointTab').onclick = () => tab(false)
$('ikTab').onclick = () => tab(true)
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
    $('ikResult').value = ''
    $('targetMode').value = 'manual'
    syncTargetMode()
    updateMarker()
  }
for (const id of ['solver', 'seedMode'])
  $(id).onchange = () => {
    cancelLive()
    $('ikResult').value = ''
  }
if (view) {
  view.onTarget = (p, e) => {
    writeFields(p.toArray(), e, true)
    if ($('liveSolve').checked && !liveTimer && !liveRunning)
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
  const version = targetVersion
  try {
    await solveTarget(version)
  } catch (e) {
    if (version === targetVersion) status(e.message, true)
  } finally {
    liveRunning = false
    if (
      version !== targetVersion &&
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
        const value = el.valueAsNumber
        if (Number.isFinite(value))
          q[i] = Math.min(kin.upper[i], Math.max(kin.lower[i], value / factor))
        draw()
      })
    }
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
      q = p.slice()
      draw()
    }
    del.textContent = '×'
    del.setAttribute('aria-label', '删除点 ' + (i + 1))
    del.onclick = () => {
      points.splice(i, 1)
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
      : '',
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
  draw()
}
$('fit').onclick = () => view?.fit(kin.frames(q))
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
async function solveTarget(version) {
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
  status('正在求解…')
  await new Promise((r) => setTimeout(r, 20))
  const t = performance.now(),
    { best, device } = await inverse(
      kin,
      target,
      seed,
      $('solver').value,
      $('backend').value,
    )
  if (version !== targetVersion) return
  if (best.converged) {
    q = best.q
    draw()
  }
  $('ikResult').value =
    (best.converged ? '已达到目标' : '未收敛，保留当前位姿') +
    ' · 位置误差 ' +
    (1000 * best.pos).toFixed(3) +
    ' mm · 角误差 ' +
    (best.rot / rad).toFixed(4) +
    '°'
  status(
    '候选位姿：' +
      device +
      ' · CPU 精解 · ' +
      (performance.now() - t).toFixed(1) +
      ' ms',
  )
}
$('addPoint').onclick = () => {
  if (points.length >= 32) return status('最多 32 个路径点', true)
  points.push(q.slice())
  invalidate()
  drawPoints()
}
for (const id of ['duration', 'profile'])
  $(id).onchange = () => {
    invalidate()
    status('')
  }
if (!window.ArmNative) $('backend').querySelector('[value=htp]').disabled = true
async function compute() {
  if (track) return
  status('正在计算轨迹…')
  await new Promise((r) => setTimeout(r, 20))
  const t = performance.now(),
    motion = sampleMotion(
      points,
      $('duration').valueAsNumber,
      $('profile').value,
    )
  const { poses, device } = await batchFK(
    kin,
    motion.samples,
    $('backend').value,
  )
  track = { ...motion, poses }
  view?.setPath(poses)
  $('scrub').disabled = false
  status(
    device +
      ' · ' +
      poses.length +
      ' 个轨迹样本 · ' +
      (performance.now() - t).toFixed(1) +
      ' ms',
  )
}
function seek(fraction) {
  const i = Math.min(
    track.samples.length - 1,
    Math.max(0, Math.round(fraction * (track.samples.length - 1))),
  )
  q = track.samples[i].slice()
  draw()
  $('scrub').value = fraction
  $('time').value = track.times[i].toFixed(2) + ' s'
}
$('scrub').oninput = () => {
  stop()
  if (track) seek(Number($('scrub').value))
}
$('play').onclick = () => {
  if (playing) {
    stop()
    return
  }
  task(async () => {
    await compute()
    const total = track.times.at(-1),
      f = Number($('scrub').value)
    const start = performance.now() - (f >= 0.999 ? 0 : f) * total * 1000
    $('play').textContent = 'Ⅱ 暂停'
    const tick = (now) => {
      const fraction = Math.min(1, (now - start) / (total * 1000))
      seek(fraction)
      if (fraction < 1) playing = requestAnimationFrame(tick)
      else stop()
    }
    playing = requestAnimationFrame(tick)
  })
}
$('csv').onclick = () =>
  task(async () => {
    await compute()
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
settings(view, () => {
  cancelLive()
  invalidate()
})
styleSelects()
$('siteNav').hidden = !/\/studio\/(index\.html)?$/.test(location.pathname)
task(() => preset('panda'))
