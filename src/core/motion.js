import { quintic, trapezoid, doubleS } from './traj'
import { poseErrorNorms, mulberry32 } from './kinematics'
import { solveIK, selectionScore } from './solvers'
import { batchFK } from './batch'
export function unitProfile(kind) {
  return kind === 'quintic'
    ? quintic(0, 1, 1)
    : kind === 'trapezoid'
      ? trapezoid(0, 1, 1, 4)
      : doubleS(0, 1, 1, 4, 20)
}
export function sampleMotion(points, seconds, kind) {
  if (points.length < 2 || points.length > 32)
    throw Error('轨迹需要 2 至 32 个路径点')
  if (!Number.isFinite(seconds) || seconds < 0.1 || seconds > 60)
    throw Error('每段时长需在 0.1 至 60 秒之间')
  const profile = unitProfile(kind)
  const steps = Math.max(2, Math.ceil(seconds * 30)),
    samples = [],
    velocities = [],
    accelerations = [],
    times = []
  for (let k = 1; k < points.length; k++) {
    for (let i = k === 1 ? 0 : 1; i <= steps; i++) {
      const t = i / steps,
        { p: f, v, a } = profile.at(t * profile.T),
        rate = profile.T / seconds
      velocities.push(
        points[k - 1].map((start, j) => (points[k][j] - start) * v * rate),
      )
      accelerations.push(
        points[k - 1].map((start, j) => (points[k][j] - start) * a * rate ** 2),
      )
      samples.push(
        i === steps
          ? points[k].slice()
          : points[k - 1].map((a, j) => a + (points[k][j] - a) * f),
      )
      times.push((k - 1 + t) * seconds)
    }
  }
  return { samples, times, velocities, accelerations }
}
export async function inverse(kin, target, q, method, backend, record = false) {
  const rng = mulberry32(1437)
  const seeds = [
    q,
    kin.home,
    ...Array.from({ length: 62 }, () => kin.sampleQ(rng)),
  ]
  const { poses, device } = await batchFK(kin, seeds, backend)
  const ranked = poses
    .map((p, i) => ({ i, ...poseErrorNorms(p, target) }))
    .sort((a, b) => selectionScore(a.pos, a.rot) - selectionScore(b.pos, b.rot))
  let best
  for (const i of new Set([0, ...ranked.slice(0, 5).map((r) => r.i)])) {
    const result = solveIK(kin, method, target, seeds[i], { record })
    if (
      !best ||
      selectionScore(result.pos, result.rot) <
        selectionScore(best.pos, best.rot)
    )
      best = result
    if (result.converged) {
      best = result
      break
    }
  }
  return { best, device }
}
