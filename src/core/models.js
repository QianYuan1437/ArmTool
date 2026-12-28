import { Euler, Matrix4, Quaternion, Vector3 } from 'three'

const rad = Math.PI / 180
const identity = () => new Matrix4()
const position = (m) => new Vector3().setFromMatrixPosition(m).toArray()
const quaternion = (m) => {
  const { w, x, y, z } = new Quaternion().setFromRotationMatrix(m)
  return [w, x, y, z]
}
export function transform(xyz = [0, 0, 0], rpy = [0, 0, 0]) {
  return identity()
    .makeRotationFromEuler(new Euler(...rpy, 'ZYX'))
    .setPosition(...xyz)
}
const specFor = (name) => ({
  name,
  ndof: 0,
  joint_names: [],
  joint_types: [],
  lower: [],
  upper: [],
  home: [],
  base_pos: [0, 0, 0],
  base_quat: [1, 0, 0, 0],
  body_pos: [],
  body_quat: [],
  joint_axis: [],
  ee_pos: [0, 0, 0],
  ee_quat: [1, 0, 0, 0],
  links: [],
  visuals: [],
})
function joint(s, name, type, origin, axis, lo, hi) {
  if (s.ndof >= 32) throw Error('最多支持 32 个活动关节')
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo)
    throw Error(name + ' 的关节限位无效')
  s.ndof++
  s.joint_names.push(name)
  s.joint_types.push(type)
  s.body_pos.push(position(origin))
  s.body_quat.push(quaternion(origin))
  s.joint_axis.push(axis)
  s.lower.push(lo)
  s.upper.push(hi)
  s.home.push(Math.max(lo, Math.min(0, hi)))
}
function tool(s, m) {
  s.ee_pos = position(m)
  s.ee_quat = quaternion(m)
  return s
}
function numbers(raw, size) {
  const parts = raw.trim().split(/[\s,]+/)
  const v = parts.map(Number)
  if (!raw.trim() || v.length !== size || v.some((x) => !Number.isFinite(x)))
    throw Error('需要 ' + size + ' 个有限数值：' + raw)
  return v
}
export const demoDH =
  '0, 90, 0.24, 0, -170, 170\n0.32, 0, 0, 0, -120, 120\n0.28, 0, 0, 0, -150, 150'
export function parseDH(text) {
  const s = specFor('DH 自定义机械臂')
  let pending = identity()
  const rows = text
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim())
  if (!rows.length) throw Error('请输入 DH 参数')
  for (const [i, row] of rows.entries()) {
    const [a, alpha, d, theta, lo, hi] = numbers(row, 6)
    pending.multiply(transform([0, 0, d], [0, 0, theta * rad]))
    joint(s, 'J' + (i + 1), 'revolute', pending, [0, 0, 1], lo * rad, hi * rad)
    pending = transform([a, 0, 0], [alpha * rad, 0, 0])
  }
  return tool(s, pending)
}
const children = (el, tag) =>
  Array.from(el?.children || []).filter((c) => c.localName === tag)
const child = (el, tag) => children(el, tag)[0]
const attr = (el, key, defaultValue) => el?.getAttribute(key) ?? defaultValue
const vector = (el, key, fallback) => numbers(attr(el, key, fallback), 3)
function origin(el) {
  const o = child(el, 'origin')
  return transform(vector(o, 'xyz', '0 0 0'), vector(o, 'rpy', '0 0 0'))
}
export function urdfTree(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  const robot = doc.documentElement
  if (robot.localName !== 'robot' || doc.querySelector('parsererror'))
    throw Error('URDF XML 格式错误')
  const links = new Map(),
    incoming = new Map(),
    parents = new Set(),
    joints = new Set()
  for (const link of children(robot, 'link')) {
    const name = attr(link, 'name')
    if (!name || links.has(name)) throw Error('连杆名称为空或重复')
    links.set(name, link)
  }
  for (const j of children(robot, 'joint')) {
    const from = attr(child(j, 'parent'), 'link'),
      to = attr(child(j, 'child'), 'link'),
      name = attr(j, 'name')
    if (
      !name ||
      joints.has(name) ||
      !links.has(from) ||
      !links.has(to) ||
      incoming.has(to)
    )
      throw Error('URDF 关节连接或名称无效')
    joints.add(name)
    incoming.set(to, { j, from })
    parents.add(from)
  }
  const roots = [...links.keys()].filter((k) => !incoming.has(k))
  if (roots.length !== 1) throw Error('URDF 需要一个根连杆')
  const verified = new Set(roots)
  for (let key of links.keys()) {
    const path = new Set()
    while (!verified.has(key)) {
      if (path.has(key)) throw Error('URDF 存在闭环')
      path.add(key)
      key = incoming.get(key).from
    }
    for (const name of path) verified.add(name)
  }
  const tips = [...links.keys()].filter((k) => !parents.has(k))
  return { links, incoming, root: roots[0], tips, robot }
}
function attachVisuals(s, link, offset, colors) {
  for (const visual of children(link, 'visual')) {
    const g = child(visual, 'geometry')?.firstElementChild
    if (!g) continue
    const mat = child(visual, 'material'),
      color = child(mat, 'color') || colors.get(attr(mat, 'name'))
    const rgba = numbers(attr(color, 'rgba', '0.65 0.74 0.8 1'), 4)
    const desc = {
      kind: g.localName,
      frame: s.ndof,
      matrix: offset.clone().multiply(origin(visual)).toArray(),
      rgba,
    }
    const positive = (v) => {
      if (v.some((n) => n <= 0)) throw Error('几何尺寸必须大于零')
      return v
    }
    switch (g.localName) {
      case 'box':
        desc.size = positive(vector(g, 'size', ''))
        break
      case 'sphere':
        desc.size = positive(numbers(attr(g, 'radius', ''), 1))
        break
      case 'cylinder':
        desc.size = positive([
          ...numbers(attr(g, 'radius', ''), 1),
          ...numbers(attr(g, 'length', ''), 1),
        ])
        break
      case 'mesh':
        desc.file = attr(g, 'filename', '')
        desc.scale = vector(g, 'scale', '1 1 1')
        break
      default:
        throw Error('不支持的 URDF 几何类型：' + g.localName)
    }
    s.visuals.push(desc)
  }
}
// Express each moving body's COM and inertia tensor in its joint frame.
// Fixed links can share a frame. Never assume a missing link is massless.
function readBody(link, fixed) {
  const data = child(link, 'inertial')
  if (!data) return null
  const mass = Number(attr(child(data, 'mass'), 'value'))
  const inertia = child(data, 'inertia')
  const [a, b, c, d, e, f] = ['ixx', 'iyy', 'izz', 'ixy', 'ixz', 'iyz'].map(
    (k) => Number(attr(inertia, k)),
  )
  const det = a * b * c + 2 * d * e * f - a * f * f - b * e * e - c * d * d
  if (
    !Number.isFinite(mass + det) ||
    !(mass > 0 && a > 0 && a * b > d * d && det > 0)
  )
    return null
  const frame = fixed.clone().multiply(origin(data))
  const R = new Matrix4().extractRotation(frame)
  const I = new Matrix4().set(a, d, e, 0, d, b, f, 0, e, f, c, 0, 0, 0, 0, 1)
  const m = R.clone().multiply(I).multiply(R.transpose()).elements
  return {
    mass,
    com: position(frame),
    inertia: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]],
  }
}
export function fromURDF(tree, tip) {
  if (!tree.links.has(tip)) throw Error('未知末端连杆')
  const s = specFor(attr(tree.robot, 'name', 'URDF') + ' / ' + tip)
  const path = []
  for (let k = tip; tree.incoming.has(k); ) {
    const { j, from } = tree.incoming.get(k)
    path.unshift([j, k])
    k = from
  }
  const colors = new Map(
    children(tree.robot, 'material').map((m) => [
      attr(m, 'name'),
      child(m, 'color'),
    ]),
  )
  let fixed = identity()
  s.bodies = []
  attachVisuals(s, tree.links.get(tree.root), fixed, colors)
  for (const [j, k] of path) {
    fixed.multiply(origin(j))
    const t = attr(j, 'type'),
      name = attr(j, 'name')
    if (child(j, 'mimic')) throw Error('该链含耦合关节 mimic：' + name)
    if (t !== 'fixed') {
      if (!['continuous', 'revolute', 'prismatic'].includes(t))
        throw Error('不支持的关节类型：' + t)
      const axis = new Vector3(...vector(child(j, 'axis'), 'xyz', '1 0 0'))
      if (axis.length() < 1e-12) throw Error(name + ' 的关节轴为零')
      const lim = child(j, 'limit')
      const lo =
        t === 'continuous' ? -Math.PI : numbers(attr(lim, 'lower', ''), 1)[0]
      const hi =
        t === 'continuous' ? Math.PI : numbers(attr(lim, 'upper', ''), 1)[0]
      joint(
        s,
        name,
        t === 'prismatic' ? t : 'revolute',
        fixed,
        axis.normalize().toArray(),
        lo,
        hi,
      )
      fixed = identity()
      s.bodies?.push([])
    }
    if (s.ndof && s.bodies) {
      const body = readBody(tree.links.get(k), fixed)
      if (body) s.bodies.at(-1).push(body)
      else s.bodies = null
    }
    attachVisuals(s, tree.links.get(k), fixed, colors)
  }
  if (!s.ndof) throw Error('所选末端链没有活动关节')
  return tool(s, fixed)
}
