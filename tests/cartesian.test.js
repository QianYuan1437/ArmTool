import { Line } from 'three'
import { ArmView } from '../src/ui/view'
import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { Kinematics, rotAngle } from '../src/core/kinematics'
import { samplePath } from '../src/core/cartesian'
import { computeEfforts } from '../src/core/dynamics'
import { sampleMotion } from '../src/core/motion'
import { waypointHistory } from '../src/core/waypoints'
import { parseDH } from '../src/core/models'

for (const model of ['panda', 'sr3']) {
  const kin = new Kinematics(
    JSON.parse(readFileSync(`public/models/${model}/robot.json`, 'utf8')),
  )
  const [a, b] = waypointHistory(kin).points
  it.each(['quintic', 'trapezoid', 'doubleS'])(
    model + ' mixed path with %s',
    async (kind) => {
      const motion = await samplePath(
        kin,
        [a, b, a, b],
        ['joint', 'linear', 'joint'],
        2,
        kind,
      )
      const { samples, velocities, accelerations, times } = motion
      expect(samples).toHaveLength(181)
      const joint = sampleMotion([a, b], 2, kind)
      expect(samples.slice(0, 61)).toEqual(joint.samples)
      expect(samples.slice(120)).toEqual(joint.samples)
      const from = kin.fk(b),
        to = kin.fk(a)
      const progress = sampleMotion([[0], [1]], 2, kind).samples
      for (let i = 0; i <= 60; i++) {
        const index = 60 + i
        const pose = kin.fk(samples[index])
        const f = progress[i][0]
        expect(times[index]).toBeCloseTo(index / 30, 10)
        expect(samples[index]).toEqual(kin.clamp(samples[index]))
        expect(rotAngle(from.R, pose.R)).toBeCloseTo(
          f * rotAngle(from.R, to.R),
          7,
        )
        pose.p.forEach((p, j) =>
          expect(p).toBeCloseTo(from.p[j] + (to.p[j] - from.p[j]) * f, 7),
        )
        if (i === 0 || i === 60)
          expect(velocities[index].every((v) => v === 0)).toBe(true)
        else
          samples[index].forEach((q, j) => {
            expect(velocities[index][j]).toBeCloseTo(
              15 * (samples[index + 1][j] - samples[index - 1][j]),
              9,
            )
            expect(accelerations[index][j]).toBeCloseTo(
              900 * (samples[index + 1][j] - 2 * q + samples[index - 1][j]),
              9,
            )
          })
      }
      const efforts = await computeEfforts(kin, motion)
      expect(efforts.length).toBe(samples.length)
      expect(efforts.flat().every(Number.isFinite)).toBe(true)
    },
  )
}

it('rejects an unreachable chord without substituting a joint arc', async () => {
  const kin = new Kinematics(parseDH('1,0,0,0,-180,180'))
  await expect(
    samplePath(kin, [[0], [0.1], [1]], ['joint', 'linear'], 2, 'quintic'),
  ).rejects.toThrow('点 2 → 3')
})

it('keeps identical and short Cartesian moves finite and detects discontinuous joint wraps', async () => {
  const kin = new Kinematics(parseDH('0,0,0,0,-360,360'))
  const path = await samplePath(
    kin,
    [[0], [0], [Math.PI]],
    ['linear', 'linear'],
    0.1,
    'doubleS',
  )
  expect(path.samples).toHaveLength(7)
  expect(path.samples.at(-1)).toEqual([Math.PI])
  expect(path.velocities.flat().every(Number.isFinite)).toBe(true)
  await expect(
    samplePath(kin, [[0], [2 * Math.PI]], ['linear'], 2, 'quintic'),
  ).rejects.toThrow('关节解不连续')
})

it('renders the traversed trail through exactly the selected TCP, including reverse seeks', async () => {
  const kin = new Kinematics(
    JSON.parse(readFileSync('public/models/panda/robot.json', 'utf8')),
  )
  const [a, b] = waypointHistory(kin).points
  const motion = await samplePath(
    kin,
    [a, b, a],
    ['linear', 'joint'],
    2,
    'quintic',
  )
  const poses = motion.samples.map((q) => kin.fk(q))
  const view = Object.assign(Object.create(ArmView.prototype), {
    path: new Line(),
    traversed: new Line(),
    showTrail: true,
    render() {},
  })
  view.setPath(poses)
  for (const i of [0, 30, 60, 120, 59, 2, 0]) {
    view.seekPath(i)
    const { drawRange, attributes } = view.traversed.geometry
    expect(drawRange.count).toBe(i + 1)
    expect(view.path.geometry.attributes.position.count).toBe(poses.length)
    expect(
      Array.from(attributes.position.array.slice(i * 3, i * 3 + 3)),
    ).toEqual(poses[i].p.map(Math.fround))
  }
  view.setPath([])
  expect(view.path.visible).toBe(false)
})
