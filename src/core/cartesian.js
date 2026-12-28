import {
  add,
  matMul3,
  scale,
  so3Exp,
  so3Log,
  sub,
  transpose3,
} from './kinematics'
import { sampleMotion, unitProfile } from './motion'
import { solveIK } from './solvers'
import { iterationMotion } from './dynamics'

function lineSegment(kin, start, end, segment) {
  const a = kin.fk(start),
    b = kin.fk(end)
  const translation = sub(b.p, a.p)
  const rotation = so3Log(matMul3(b.R, transpose3(a.R)))
  const fail = (f, reason) => {
    throw Error(
      `点 ${segment + 1} → ${segment + 2} · 直线进度 ${(100 * f).toFixed(1)}% · ${reason}。请调整路径点或改用关节空间`,
    )
  }
  function solve(f) {
    const target = {
      p: add(a.p, scale(translation, f)),
      R: matMul3(so3Exp(scale(rotation, f)), a.R),
    }
    // Project a continuous joint reference onto the line. This anchors both
    // endpoint configurations even for a redundant arm such as Panda.
    const reference = start.map((q, j) => q + (end[j] - q) * f)
    const result = solveIK(kin, 'NR', target, reference, {
      record: false,
      maxIters: 40,
      tolP: 1e-10,
      tolR: 1e-10,
    })
    if (!(result.pos < 1e-7 && result.rot < 1e-7))
      fail(f, '无法求得限位内的末端位姿')
    return result.q
  }
  // Subdivide coarse intervals and suspected branch changes. A true jump
  // persists under refinement, unlike a fast continuous movement.
  function check(u, left, v, right, depth = 0) {
    if (
      v - u <= 0.1 &&
      left.every(
        (q, j) =>
          Math.abs(q - right[j]) <=
          (kin.spec.joint_types?.[j] === 'prismatic' ? 0.025 : 0.25),
      )
    )
      return
    if (depth >= 12) fail(v, '关节解不连续')
    const mid = (u + v) / 2
    const q = solve(mid)
    check(u, left, mid, q, depth + 1)
    check(mid, q, v, right, depth + 1)
  }
  return { solve, check }
}

export async function samplePath(kin, points, modes, seconds, kind) {
  const motion = sampleMotion(points, seconds, kind)
  const steps = (motion.samples.length - 1) / (points.length - 1)
  const profile = unitProfile(kind)
  let lastYield = performance.now()
  for (let k = 0; k < points.length - 1; k++) {
    if (modes[k] !== 'linear') continue
    const line = lineSegment(kin, points[k], points[k + 1], k)
    const offset = k * steps
    let previous = 0
    for (let i = 1; i <= steps; i++) {
      const index = offset + i
      const f = i === steps ? 1 : profile.at((i / steps) * profile.T).p
      if (i !== steps) motion.samples[index] = line.solve(f)
      line.check(previous, motion.samples[index - 1], f, motion.samples[index])
      previous = f
      if ((i % 8 === 0 || i === steps) && performance.now() - lastYield > 20) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        lastYield = performance.now()
      }
    }

    // Differentiate the solved joints within this segment only. Profiles
    // come to rest at each waypoint. The previous segment owns a shared knot.
    const rows = motion.samples.slice(offset, offset + steps + 1)
    const { velocities, accelerations } = iterationMotion(rows, seconds)
    const zero = rows[0].map(() => 0)
    velocities[0] = velocities[steps] = accelerations[steps] = zero
    accelerations[0] =
      profile.at(0).a === 0
        ? zero
        : rows[0].map((q, j) => 2 * (rows[1][j] - q) * (steps / seconds) ** 2)
    for (let i = k ? 1 : 0; i <= steps; i++) {
      motion.velocities[offset + i] = velocities[i]
      motion.accelerations[offset + i] = accelerations[i]
    }
  }
  return motion
}
