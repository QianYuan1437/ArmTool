/**
 * Classical IK solvers, a single-configuration port of `ikzoo.solvers.classical`.
 *
 * Every Jacobian solver iterates  q <- clamp(q + clipNorm(dq, maxStep))  with its own rule
 * for dq, and stops when |e_p| < tolP and |e_r| < tolR. CCD sweeps the joints from the wrist
 * down, solving a 1-D alignment problem per joint.
 */

import {
  type Kinematics,
  type Pose,
  type Rng,
  type Vec3,
  add,
  col3,
  cross,
  dot,
  matMul3,
  matToQuat,
  norm,
  poseError,
  poseErrorNorms,
  scale,
  sub,
  transpose3,
} from './kinematics'
import { gramCols, gramRows, matTvec, matvec, pinvSolve, solveSPD, solveSym, svd } from './linalg'

export type SolverId = 'JT' | 'NR' | 'DLS' | 'SDLS' | 'LM' | 'QP' | 'CCD'

export interface IterRecord {
  /** Configuration at the start of the iteration. */
  q: number[]
  /** Position error norm (m). */
  pos: number
  /** Rotation error norm (rad). */
  rot: number
}

export interface IKResult {
  q: number[]
  /** One record per iteration, plus the final state. */
  history: IterRecord[]
  iters: number
  pos: number
  rot: number
  converged: boolean
  timeMs: number
}

export interface SolveOptions {
  maxIters?: number
  tolP?: number
  tolR?: number
  maxStep?: number
  /** Record the per-iteration history (default true). */
  record?: boolean
}

export interface SolverInfo {
  id: SolverId
  label: string
  maxIters: number
}

export const SOLVERS: SolverInfo[] = [
  { id: 'JT', label: 'Jacobian 转置 (JT)', maxIters: 1000 },
  { id: 'NR', label: '伪逆 Newton-Raphson (NR)', maxIters: 200 },
  { id: 'DLS', label: '阻尼最小二乘 (DLS)', maxIters: 200 },
  { id: 'SDLS', label: '选择性阻尼 (SDLS)', maxIters: 200 },
  { id: 'LM', label: 'Levenberg-Marquardt (LM)', maxIters: 200 },
  { id: 'QP', label: '带关节限位的 QP', maxIters: 200 },
  { id: 'CCD', label: '循环坐标下降 (CCD)', maxIters: 300 },
]

export const TOL_P = 1e-5
export const TOL_R = 1e-4

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function clipNorm(dq: Float64Array, maxNorm: number): Float64Array {
  const n = norm(dq)
  if (n > maxNorm) for (let i = 0; i < dq.length; i++) dq[i] *= maxNorm / n
  return dq
}

type StepRule = (J: Float64Array, e: number[], q: number[], kin: Kinematics) => Float64Array

const DLS_DAMPING = 0.05
const LM_WBAR = 1e-3
const QP_DAMPING = 0.02
const QP_INNER = 40
const QP_BOX = 0.2
const SDLS_GAMMA_MAX = 0.785

const stepJT: StepRule = (J, e, _q, kin) => {
  const n = kin.n
  const g = matTvec(J, e, 6, n)
  const Jg = matvec(J, g, 6, n)
  const alpha = dot6(e, Jg) / Math.max(dot6(Jg, Jg), 1e-12)
  return g.map((v) => alpha * v)
}

const stepNR: StepRule = (J, e, _q, kin) => pinvSolve(J, e, 6, kin.n)

const stepDLS: StepRule = (J, e, _q, kin) => {
  const A = gramRows(J, 6, kin.n, DLS_DAMPING ** 2)
  return matTvec(J, solveSym(A, e, 6), 6, kin.n)
}

const stepLM: StepRule = (J, e, _q, kin) => {
  const E = 0.5 * dot6(e, e)
  const H = gramCols(J, 6, kin.n, E + LM_WBAR)
  return solveSym(H, matTvec(J, e, 6, kin.n), kin.n)
}

const stepQP: StepRule = (J, e, q, kin) => {
  const n = kin.n
  const H = gramCols(J, 6, n, QP_DAMPING ** 2)
  const g = matTvec(J, e, 6, n).map((v) => -v)
  const lo = q.map((qi, i) => Math.max(kin.lower[i] - qi, -QP_BOX))
  const hi = q.map((qi, i) => Math.min(kin.upper[i] - qi, QP_BOX))
  let L = 0
  for (let i = 0; i < n * n; i++) L += H[i] * H[i]
  L = Math.max(Math.sqrt(L), 1e-9)
  let x = new Float64Array(n)
  let y = new Float64Array(n)
  let t = 1
  for (let it = 0; it < QP_INNER; it++) {
    const grad = matvec(H, y, n, n)
    const xNew = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      xNew[i] = Math.min(Math.max(y[i] - (grad[i] + g[i]) / L, lo[i]), hi[i])
    }
    const tNew = 0.5 * (1 + Math.sqrt(1 + 4 * t * t))
    const mom = (t - 1) / tNew
    y = xNew.map((v, i) => v + mom * (v - x[i]))
    x = xNew
    t = tNew
  }
  return x
}

/** Selectively damped least squares (Buss & Kim 2005), position and rotation as two effectors. */
const stepSDLS: StepRule = (J, e, _q, kin) => {
  const n = kin.n
  const { U, S, V, r } = svd(J, 6, n)
  const rho = new Float64Array(n)
  for (let j = 0; j < n; j++) {
    rho[j] =
      Math.hypot(J[j], J[n + j], J[2 * n + j]) + Math.hypot(J[3 * n + j], J[4 * n + j], J[5 * n + j])
  }
  const dq = new Float64Array(n)
  for (let i = 0; i < r; i++) {
    const sInv = S[i] > 1e-6 ? 1 / S[i] : 0
    let alpha = 0
    for (let k = 0; k < 6; k++) alpha += U[k * r + i] * e[k]
    const N =
      Math.hypot(U[i], U[r + i], U[2 * r + i]) + Math.hypot(U[3 * r + i], U[4 * r + i], U[5 * r + i])
    let M = 0
    for (let j = 0; j < n; j++) M += Math.abs(V[j * r + i]) * rho[j]
    M *= sInv
    const gamma = Math.min(N / Math.max(M, 1e-12), 1) * SDLS_GAMMA_MAX
    let mx = 0
    const phi = new Float64Array(n)
    for (let j = 0; j < n; j++) {
      phi[j] = V[j * r + i] * sInv * alpha
      mx = Math.max(mx, Math.abs(phi[j]))
    }
    const c = Math.min(gamma / Math.max(mx, 1e-12), 1)
    for (let j = 0; j < n; j++) dq[j] += phi[j] * c
  }
  let mx = 0
  for (let j = 0; j < n; j++) mx = Math.max(mx, Math.abs(dq[j]))
  const c = Math.min(SDLS_GAMMA_MAX / Math.max(mx, 1e-12), 1)
  return dq.map((v) => v * c)
}

const STEP_RULES: Record<Exclude<SolverId, 'CCD'>, StepRule> = {
  JT: stepJT,
  NR: stepNR,
  DLS: stepDLS,
  SDLS: stepSDLS,
  LM: stepLM,
  QP: stepQP,
}

function dot6(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0
  for (let i = 0; i < 6; i++) s += a[i] * b[i]
  return s
}

function finish(
  q: number[],
  history: IterRecord[],
  iters: number,
  pos: number,
  rot: number,
  tolP: number,
  tolR: number,
  t0: number,
): IKResult {
  return { q, history, iters, pos, rot, converged: pos < tolP && rot < tolR, timeMs: now() - t0 }
}

function solveJacobian(
  kin: Kinematics,
  rule: StepRule,
  target: Pose,
  q0: ArrayLike<number>,
  opts: Required<SolveOptions>,
): IKResult {
  const t0 = now()
  const { maxIters, tolP, tolR, maxStep, record } = opts
  let q = kin.clamp(q0)
  const history: IterRecord[] = []
  let iters = 0
  for (;;) {
    const { ee, J } = kin.jacobian(q)
    const e = poseError(ee.p, ee.R, target.p, target.R)
    const pos = Math.hypot(e[0], e[1], e[2])
    const rot = Math.hypot(e[3], e[4], e[5])
    if (record) history.push({ q: q.slice(), pos, rot })
    if ((pos < tolP && rot < tolR) || iters >= maxIters) {
      return finish(q, history, iters, pos, rot, tolP, tolR, t0)
    }
    const dq = clipNorm(rule(J, e, q, kin), maxStep)
    q = kin.clamp(q.map((v, i) => v + dq[i]))
    iters++
  }
}

const CCD_RHO = 0.1

function ccdPoints(p: Vec3, R: number[]): Vec3[] {
  return [p, add(p, scale(col3(R, 0), CCD_RHO)), add(p, scale(col3(R, 1), CCD_RHO))]
}

function solveCCD(kin: Kinematics, target: Pose, q0: ArrayLike<number>, opts: Required<SolveOptions>): IKResult {
  const t0 = now()
  const { maxIters, tolP, tolR, record } = opts
  const q = kin.clamp(q0)
  const tgt = ccdPoints(target.p, target.R)
  const history: IterRecord[] = []
  let iters = 0
  for (;;) {
    const { pos, rot } = poseErrorNorms(kin.fk(q), target)
    if (record) history.push({ q: q.slice(), pos, rot })
    if ((pos < tolP && rot < tolR) || iters >= maxIters) {
      return finish(q, history, iters, pos, rot, tolP, tolR, t0)
    }
    for (let i = kin.n - 1; i >= 0; i--) {
      const f = kin.frames(q)
      const a = f.jointAxis[i]
      const o = f.jointPos[i]
      const cur = ccdPoints(f.ee.p, f.ee.R)
      let s = 0
      let c = 0
      for (let k = 0; k < 3; k++) {
        let u = sub(cur[k], o)
        let v = sub(tgt[k], o)
        u = sub(u, scale(a, dot(u, a)))
        v = sub(v, scale(a, dot(v, a)))
        s += dot(a, cross(u, v))
        c += dot(u, v)
      }
      q[i] = Math.min(kin.upper[i], Math.max(kin.lower[i], q[i] + Math.atan2(s, c)))
    }
    iters++
  }
}

function withDefaults(id: SolverId, opts: SolveOptions): Required<SolveOptions> {
  const info = SOLVERS.find((s) => s.id === id)
  return {
    maxIters: opts.maxIters ?? info?.maxIters ?? 200,
    tolP: opts.tolP ?? TOL_P,
    tolR: opts.tolR ?? TOL_R,
    maxStep: opts.maxStep ?? 0.3,
    record: opts.record ?? true,
  }
}

/** Solve IK for one target pose with one of the classical solvers. */
export function solveIK(
  kin: Kinematics,
  id: SolverId,
  target: Pose,
  q0: ArrayLike<number> = kin.home,
  opts: SolveOptions = {},
): IKResult {
  const o = withDefaults(id, opts)
  return id === 'CCD' ? solveCCD(kin, target, q0, o) : solveJacobian(kin, STEP_RULES[id], target, q0, o)
}

/** Scalar used to rank candidates: 1 rad of rotation counts like 10 cm. */
export const selectionScore = (pos: number, rot: number): number => pos + 0.1 * rot

export interface MultiStartOptions extends SolveOptions {
  /** Number of seeds K (default 32); the first seed is q0. */
  seeds?: number
  rng?: Rng
}

export interface MultiStartResult extends IKResult {
  /** Final configuration of every seed, sorted by selection score (best first). */
  candidates: IKResult[]
  /** Iterations summed over all seeds (`iters` is that of the best seed). */
  totalIters: number
}

/**
 * Run `id` from K seeds and keep the best result (the cuRobo / PyRoki recipe). Only the
 * best candidate keeps its iteration history.
 */
export function multiStartIK(
  kin: Kinematics,
  id: SolverId,
  target: Pose,
  q0: ArrayLike<number> = kin.home,
  opts: MultiStartOptions = {},
): MultiStartResult {
  const t0 = now()
  const K = Math.max(1, opts.seeds ?? 32)
  const rng = opts.rng ?? Math.random
  const candidates: IKResult[] = []
  for (let k = 0; k < K; k++) {
    const seed = k === 0 ? Array.from(q0) : kin.sampleQ(rng)
    candidates.push(solveIK(kin, id, target, seed, opts))
  }
  candidates.sort((a, b) => selectionScore(a.pos, a.rot) - selectionScore(b.pos, b.rot))
  const best = candidates[0]
  const totalIters = candidates.reduce((s, c) => s + c.iters, 0)
  for (const c of candidates.slice(1)) c.history = []
  return { ...best, candidates, totalIters, timeMs: now() - t0 }
}

// ============================================================================================
// frax (Morton & Pavone, StanfordASL 2026): browser re-implementation of `DiffIKSolver.converge`
// and `GlobalIKSolver` (frax/ik/solver.py, global_ik.py). Unofficial; checked against frax 0.2.0
// by site/test/frax.test.ts (fixtures from site/scripts/make_frax_reference.py).
//
// Each iterate solves the differential-IK QP over joint velocities v
//   min_v  sum_tasks ||W (J v - v_des)||^2 + (reg + damping * task_err) ||v||^2
//   s.t.   max(-v_max, gamma (q_min - q)) <= v <= min(v_max, gamma (q_max - q))   (CBF joint limits)
// frax solves it with ElastiQP (inequalities get an exact l1 relaxation); with only these box
// constraints the QP is always feasible inside the joint limits, the relaxation is inactive and
// an exact box-QP active-set solve gives the same v.
// ============================================================================================

/** Panda joint velocity limits (rad/s), as in frax's URDF. */
export const FRAX_V_MAX: number[] = [2.175, 2.175, 2.175, 2.175, 2.61, 2.61, 2.61]

const FRAX_REG = 1e-8
const FRAX_CBF_GAIN = 10
const FRAX_PENALTY = 1e6
const FRAX_MIN_STEP_RATIO = 1e-3
const FRAX_POSTURE_WEIGHT = 0.01
const FRAX_POSTURE_GAIN = 1

export interface FraxOptions {
  /** Posture task toward `home` (weight 0.01, gain 1), as in frax's example. Default true. */
  posture?: boolean
  /** Posture reference (default kin.home). */
  home?: ArrayLike<number>
  /** Stop tolerance on max|v| (default 1e-4 with posture, 1e-7 without). */
  tol?: number
  /** Max converge iterations (default 200 with posture, 300 without). */
  maxIters?: number
  /** EE task gains gain_pos = gain_rot (1/s, default 10). */
  gain?: number
  /** Levenberg-Marquardt damping per unit of task cost (frax's DiffIKSolver default: 0). */
  damping?: number
  /** Joint velocity limits (default FRAX_V_MAX). */
  vMax?: ArrayLike<number>
  /** Success thresholds for IKResult.converged (default 1e-3 m / 0.2 deg, the strict benchmark ones). */
  tolP?: number
  tolR?: number
  /** Record the history of accepted iterates (default true). */
  record?: boolean
}

export interface FraxResult extends IKResult {
  /** frax's cost at the returned q: ||W v_des||^2 (+ l1 penalty of violated limits). */
  cost: number
  /** Number of accepted steps (iters counts accepted and rejected ones, like frax). */
  accepted: number
  stop: 'tol' | 'dt' | 'maxIters'
}

/**
 * Minimise 0.5 x^T P x + c^T x subject to lo <= x <= hi (P symmetric positive definite, n small)
 * with a primal active-set method; exact up to round-off.
 */
export function boxQP(P: Float64Array, c: ArrayLike<number>, lo: ArrayLike<number>, hi: ArrayLike<number>, n: number): Float64Array {
  const x = new Float64Array(n)
  // 0: free, -1: at lower bound, +1: at upper bound
  const state = new Int8Array(n)
  for (let i = 0; i < n; i++) {
    x[i] = Math.min(Math.max(0, lo[i]), hi[i])
    if (lo[i] >= hi[i]) state[i] = -1
  }
  for (let it = 0; it < 10 * n + 20; it++) {
    const free: number[] = []
    for (let i = 0; i < n; i++) if (state[i] === 0) free.push(i)
    // Equality-constrained minimiser on the free set.
    const m = free.length
    const target = new Float64Array(n)
    target.set(x)
    if (m) {
      const A = new Float64Array(m * m)
      const b = new Float64Array(m)
      for (let a = 0; a < m; a++) {
        const i = free[a]
        let s = -c[i]
        for (let j = 0; j < n; j++) if (state[j] !== 0) s -= P[i * n + j] * x[j]
        b[a] = s
        for (let bb = 0; bb < m; bb++) A[a * m + bb] = P[i * n + free[bb]]
      }
      const y = solveSPD(A, b, m) ?? solveSym(A, b, m)
      free.forEach((i, a) => (target[i] = y[a]))
    }
    // Step towards it, stopping at the first blocking bound.
    let alpha = 1
    let block = -1
    let blockSide = 0
    for (const i of free) {
      const d = target[i] - x[i]
      if (d > 0 && target[i] > hi[i]) {
        const a = (hi[i] - x[i]) / d
        if (a < alpha) [alpha, block, blockSide] = [a, i, 1]
      } else if (d < 0 && target[i] < lo[i]) {
        const a = (lo[i] - x[i]) / d
        if (a < alpha) [alpha, block, blockSide] = [a, i, -1]
      }
    }
    for (const i of free) x[i] += alpha * (target[i] - x[i])
    if (block >= 0) {
      x[block] = blockSide > 0 ? hi[block] : lo[block]
      state[block] = blockSide
      continue
    }
    // Optimal on this working set: release the bound with the most negative multiplier.
    let worst = -1
    let worstVal = -1e-14
    for (let i = 0; i < n; i++) {
      if (state[i] === 0 || lo[i] >= hi[i]) continue
      let g = c[i]
      for (let j = 0; j < n; j++) g += P[i * n + j] * x[j]
      const mult = state[i] < 0 ? g : -g // >= 0 at the optimum
      if (mult < worstVal) {
        worstVal = mult
        worst = i
      }
    }
    if (worst < 0) break
    state[worst] = 0
  }
  return x
}

interface FraxQP {
  v: Float64Array
  cost: number
}

interface FraxSetup {
  gain: number
  posture: boolean
  home: ArrayLike<number>
  damping: number
  vMax: ArrayLike<number>
}

/** frax's orientation error: 2 sign(w) vec(quat(R R*^T)) (world frame, ~ Log(R R*^T)). */
function fraxRotError(R: number[], RT: number[]): number[] {
  const q = matToQuat(matMul3(R, transpose3(RT))) // w >= 0
  return [2 * q[1], 2 * q[2], 2 * q[3]]
}

/** Build and solve the differential-IK QP at q; cost = QP objective at v = 0 (frax's `cost`). */
function fraxSolveQP(kin: Kinematics, target: Pose, q: ArrayLike<number>, s: FraxSetup): FraxQP {
  const n = kin.n
  const { ee, J } = kin.jacobian(q)
  const er = fraxRotError(ee.R, target.R)
  // Weighted task rows: 6 EE rows (weight 1), optional n posture rows (weight 0.01, J = I).
  const rows = 6 + (s.posture ? n : 0)
  const WJ = new Float64Array(rows * n)
  const wv = new Float64Array(rows)
  WJ.set(J)
  for (let k = 0; k < 3; k++) {
    wv[k] = -s.gain * (ee.p[k] - target.p[k])
    wv[3 + k] = -s.gain * er[k]
  }
  if (s.posture) {
    for (let i = 0; i < n; i++) {
      WJ[(6 + i) * n + i] = FRAX_POSTURE_WEIGHT
      wv[6 + i] = FRAX_POSTURE_WEIGHT * -FRAX_POSTURE_GAIN * (q[i] - s.home[i])
    }
  }
  let taskErr = 0
  for (let k = 0; k < rows; k++) taskErr += wv[k] * wv[k]
  // 0.5 v^T (2P) v + (2c)^T v  has the same minimiser as  v^T P v + 2 c^T v.
  const P = gramCols(WJ, rows, n, FRAX_REG + s.damping * taskErr)
  const g = matTvec(WJ, wv, rows, n).map((v) => -v)
  const lo = new Float64Array(n)
  const hi = new Float64Array(n)
  let penalty = 0
  for (let i = 0; i < n; i++) {
    hi[i] = Math.min(s.vMax[i], FRAX_CBF_GAIN * (kin.upper[i] - q[i]))
    lo[i] = Math.max(-s.vMax[i], FRAX_CBF_GAIN * (kin.lower[i] - q[i]))
    penalty += Math.max(-hi[i], 0) + Math.max(lo[i], 0)
    if (lo[i] > hi[i]) lo[i] = hi[i] = 0.5 * (lo[i] + hi[i]) // infeasible (q far outside its limits)
  }
  return { v: boxQP(P, g, lo, hi, n), cost: taskErr + FRAX_PENALTY * penalty }
}

function fraxSetup(kin: Kinematics, opts: FraxOptions): FraxSetup {
  return {
    gain: opts.gain ?? 10,
    posture: opts.posture ?? true,
    home: opts.home ?? kin.home,
    damping: opts.damping ?? 0,
    vMax: opts.vMax ?? FRAX_V_MAX,
  }
}

/**
 * One differential-IK QP at q (frax's `DiffIKSolver.solve`): the joint velocity v and the cost
 * of q. `q + v dt` is one `DiffIKSolver.step`, frax's teleoperation-style controller.
 */
export function fraxVelocity(
  kin: Kinematics,
  target: Pose,
  q: ArrayLike<number>,
  opts: FraxOptions = {},
): { v: number[]; cost: number } {
  const { v, cost } = fraxSolveQP(kin, target, q, fraxSetup(kin, opts))
  return { v: Array.from(v), cost }
}

const maxAbs = (v: ArrayLike<number>): number => {
  let m = 0
  for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]))
  return m
}

/**
 * frax's `DiffIKSolver.converge`: integrate q <- q + v dt with the QP velocity, accept a step only
 * if it lowers the cost; dt doubles (<= dt_max = 1 / max gain) on accept and halves on reject;
 * stop when max|v| <= tol after an accepted step, when dt < 1e-3 dt_max, or after maxIters.
 */
export function fraxIK(kin: Kinematics, target: Pose, q0: ArrayLike<number>, opts: FraxOptions = {}): FraxResult {
  const t0 = now()
  const setup = fraxSetup(kin, opts)
  const posture = setup.posture
  const tol = opts.tol ?? (posture ? 1e-4 : 1e-7)
  const maxIters = opts.maxIters ?? (posture ? 200 : 300)
  const tolP = opts.tolP ?? 1e-3
  const tolR = opts.tolR ?? (0.2 * Math.PI) / 180
  const record = opts.record ?? true
  // dt_max = 1 / largest gain over the tasks and the joint-limit CBF (frax's GlobalIKSolver default).
  const dtMax = 1 / Math.max(setup.gain, posture ? FRAX_POSTURE_GAIN : 0, FRAX_CBF_GAIN)
  const dtMin = FRAX_MIN_STEP_RATIO * dtMax

  const history: IterRecord[] = []
  const push = (q: number[]) => {
    if (!record) return
    const { pos, rot } = poseErrorNorms(kin.fk(q), target)
    history.push({ q: q.slice(), pos, rot })
  }
  let q = Array.from(q0)
  let { v, cost } = fraxSolveQP(kin, target, q, setup)
  push(q)
  let dt = dtMax
  let iters = 0
  let accepted = 0
  let stop: FraxResult['stop'] = maxAbs(v) <= tol ? 'tol' : 'maxIters'
  while (stop === 'maxIters' && iters < maxIters) {
    const qNew = q.map((qi, i) => qi + v[i] * dt)
    const sol = fraxSolveQP(kin, target, qNew, setup)
    const accept = sol.cost < cost
    if (accept) {
      q = qNew
      v = sol.v
      cost = sol.cost
      accepted++
      push(q)
      dt = Math.min(2 * dt, dtMax)
    } else {
      dt *= 0.5
    }
    iters++
    if (accept && maxAbs(v) <= tol) stop = 'tol'
    else if (dt < dtMin) stop = 'dt'
  }
  const { pos, rot } = poseErrorNorms(kin.fk(q), target)
  return {
    q,
    history,
    iters,
    pos,
    rot,
    converged: pos < tolP && rot < tolR,
    timeMs: now() - t0,
    cost,
    accepted,
    stop,
  }
}

/**
 * frax's `GlobalIKSolver` (cost_tol = None): converge from q0 and from seeds - 1 uniform samples
 * in the joint box, keep the lowest cost. Candidates are returned sorted by cost; only the best
 * keeps its history.
 */
export function fraxGlobalIK(
  kin: Kinematics,
  target: Pose,
  q0: ArrayLike<number>,
  opts: FraxOptions & { seeds?: number; rng?: Rng } = {},
): FraxResult & { candidates: FraxResult[]; totalIters: number } {
  const t0 = now()
  const K = Math.max(1, opts.seeds ?? 32)
  const rng = opts.rng ?? Math.random
  const candidates: FraxResult[] = []
  for (let k = 0; k < K; k++) {
    const seed = k === 0 ? Array.from(q0) : kin.sampleQ(rng)
    candidates.push(fraxIK(kin, target, seed, opts))
  }
  candidates.sort((a, b) => a.cost - b.cost)
  for (const c of candidates.slice(1)) c.history = []
  const totalIters = candidates.reduce((s, c) => s + c.iters, 0)
  return { ...candidates[0], candidates, totalIters, timeMs: now() - t0 }
}
