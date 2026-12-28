import { add, sub, cross, dot, scale, matVec3, transpose3 } from './kinematics'

// Newton–Euler recursion in the world frame. Units are m, rad, kg, s.
// Offsets point from the parent origin to a point fixed to the parent.
function translate(a, alpha, omega, offset) {
  return add(a, add(cross(alpha, offset), cross(omega, cross(omega, offset))))
}
export function inverseDynamics(kin, q, dq, ddq) {
  const { bodies, joint_types: types } = kin.spec
  if (!bodies) return null
  const { links, jointAxis } = kin.frames(q)
  let acceleration = [0, 0, 9.80665],
    omega = [0, 0, 0],
    alpha = [0, 0, 0]
  const loads = bodies.map((parts, i) => {
    const { p, R } = links[i + 1],
      axis = jointAxis[i]
    acceleration = translate(acceleration, alpha, omega, sub(p, links[i].p))
    const rate = scale(axis, dq[i]),
      change = scale(axis, ddq[i])
    if (types?.[i] === 'prismatic') {
      acceleration = add(
        acceleration,
        add(change, scale(cross(omega, rate), 2)),
      )
    } else {
      alpha = add(alpha, add(change, cross(omega, rate)))
      omega = add(omega, rate)
    }
    let force = [0, 0, 0],
      moment = [0, 0, 0]
    const rt = transpose3(R)
    for (const { mass, com, inertia } of parts) {
      const r = matVec3(R, com)
      const f = scale(translate(acceleration, alpha, omega, r), mass)
      const I = (v) => matVec3(R, matVec3(inertia, matVec3(rt, v)))
      force = add(force, f)
      moment = add(
        moment,
        add(cross(r, f), add(I(alpha), cross(omega, I(omega)))),
      )
    }
    return { force, moment }
  })
  const efforts = []
  for (let i = loads.length - 1; i >= 0; i--) {
    const { force, moment } = loads[i]
    efforts[i] = dot(jointAxis[i], types?.[i] === 'prismatic' ? force : moment)
    if (i) {
      const parent = loads[i - 1]
      parent.force = add(parent.force, force)
      parent.moment = add(
        parent.moment,
        add(moment, cross(sub(links[i + 1].p, links[i].p), force)),
      )
    }
  }
  return efforts
}

// Iterations have no physical time law. Differentiate the uniform replay clock.
export function iterationMotion(history, duration) {
  const samples = history.length === 1 ? [history[0], history[0]] : history
  const last = samples.length - 1,
    dt = duration / last
  const velocities = samples.map((row, i) => {
    const a = Math.max(i - 1, 0),
      b = Math.min(i + 1, last)
    return row.map((_, j) => (samples[b][j] - samples[a][j]) / ((b - a) * dt))
  })
  const accelerations = samples.map((row, i) => {
    const k = Math.min(Math.max(1, i), last - 1)
    return row.map((_, j) =>
      last < 2
        ? 0
        : (samples[k + 1][j] - 2 * samples[k][j] + samples[k - 1][j]) /
          (dt * dt),
    )
  })
  return {
    samples,
    times: samples.map((_, i) => (duration * i) / last),
    velocities,
    accelerations,
    iterations: true,
  }
}
export async function computeEfforts(kin, motion) {
  if (!kin.spec.bodies) return null
  const rows = []
  let start = performance.now()
  for (let i = 0; i < motion.samples.length; i++) {
    rows.push(
      inverseDynamics(
        kin,
        motion.samples[i],
        motion.velocities[i],
        motion.accelerations[i],
      ),
    )
    if (i % 128 === 0 && performance.now() - start > 24) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      start = performance.now()
    }
  }
  return rows
}
