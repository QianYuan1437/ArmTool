// @vitest-environment jsdom
import { it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  Kinematics,
  add,
  matVec3,
  dot,
  sub,
  scale,
  transpose3,
} from '../src/core/kinematics'
import { fromURDF, urdfTree, parseDH } from '../src/core/models'
import { sampleMotion } from '../src/core/motion'
import { inverseDynamics, iterationMotion } from '../src/core/dynamics'

it.each(['quintic', 'trapezoid', 'doubleS'])(
  'uses derivatives in physical time for %s',
  (profile) => {
    const fast = sampleMotion(
      [
        [0, 1],
        [2, 0],
        [3, 3],
      ],
      1,
      profile,
    )
    const slow = sampleMotion(
      [
        [0, 1],
        [2, 0],
        [3, 3],
      ],
      2,
      profile,
    )
    expect(fast.velocities[30]).toEqual([0, -0])
    for (const i of [2, 10, 14, 31, 48, 56]) {
      expect(slow.velocities[2 * i][0] * 2).toBeCloseTo(
        fast.velocities[i][0],
        8,
      )
      expect(slow.accelerations[2 * i][1] * 4).toBeCloseTo(
        fast.accelerations[i][1],
        8,
      )
      expect(
        (slow.samples[2 * i + 1][0] - slow.samples[2 * i - 1][0]) * 15,
      ).toBeCloseTo(slow.velocities[2 * i][0], 2)
    }
  },
)
it('handles constant and quadratic iteration playback', () => {
  expect(iterationMotion([[4]], 2).velocities).toEqual([[0], [0]])
  const m = iterationMotion([[0], [1], [4], [9]], 3)
  expect(m.accelerations.flat()).toEqual([2, 2, 2, 2])
  expect(m.velocities[2]).toEqual([4])
})
it('projects prismatic force and revolute moments, including fixed bodies', () => {
  const body =
    '<inertial><mass value="2"/><origin xyz="1 0 0"/><inertia ixx=".1" iyy=".2" izz=".2" ixy="0" ixz="0" iyz="0"/></inertial>'
  const chain = (type, axis) =>
    new Kinematics(
      fromURDF(
        urdfTree(
          '<robot name="test"><link name="base"/><link name="arm">' +
            body +
            '</link><link name="tip">' +
            body +
            '</link><joint name="move" type="' +
            type +
            '"><parent link="base"/><child link="arm"/><axis xyz="' +
            axis +
            '"/><limit lower="-1" upper="1"/></joint><joint name="tool" type="fixed"><parent link="arm"/><child link="tip"/><origin xyz="1 0 0"/></joint></robot>',
        ),
        'tip',
      ),
    )
  expect(
    inverseDynamics(chain('prismatic', '0 0 1'), [0], [0], [3])[0],
  ).toBeCloseTo(4 * (9.80665 + 3))
  expect(
    inverseDynamics(chain('revolute', '0 1 0'), [0], [0], [3])[0],
  ).toBeCloseTo(-6 * 9.80665 + 3 * 10.4)
  expect(
    inverseDynamics(new Kinematics(parseDH('1,0,0,0,-90,90')), [0], [0], [0]),
  ).toBeNull()
})
// Independent work-energy check via numerical differentiation of COM positions.
it.each(['sr3', 'panda'])(
  'checks gravity and mechanical power on %s',
  (name) => {
    const kin = new Kinematics(
      JSON.parse(readFileSync('public/models/' + name + '/robot.json', 'utf8')),
    )
    const q = kin.home.map((v, j) => v + 0.09 * (j + 1)),
      v = q.map((_, j) => 0.7 * Math.sin(j + 1)),
      a = q.map((_, j) => 0.42 * Math.cos(j + 1))
    const zero = q.map(() => 0)
    const step = (x, dx, h) => x.map((val, i) => val + h * dx[i])
    const h = 1e-4
    function energy(q, v) {
      const { links, jointAxis } = kin.frames(q),
        before = kin.frames(step(q, v, -h)),
        after = kin.frames(step(q, v, h))
      let omega = [0, 0, 0],
        E = 0
      kin.spec.bodies.forEach((parts, i) => {
        omega = add(omega, scale(jointAxis[i], v[i]))
        const local = matVec3(transpose3(links[i + 1].R), omega)
        for (const { mass, com, inertia } of parts) {
          const pos = ({ links }) =>
            add(links[i + 1].p, matVec3(links[i + 1].R, com))
          const speed = scale(sub(pos(after), pos(before)), 0.5 / h)
          E +=
            mass * (9.80665 * pos({ links })[2] + dot(speed, speed) / 2) +
            dot(local, matVec3(inertia, local)) / 2
        }
      })
      return E
    }
    const gravity = inverseDynamics(kin, q, zero, zero)
    for (let j = 0; j < q.length; j++) {
      const d = q.map((_, i) => Number(i === j))
      expect(gravity[j]).toBeCloseTo(
        (energy(step(q, d, h), zero) - energy(step(q, d, -h), zero)) / (2 * h),
        5,
      )
    }
    const power = inverseDynamics(kin, q, v, a).reduce(
      (sum, t, j) => sum + t * v[j],
      0,
    )
    const E = (t) => energy(step(q, v, t), step(v, a, t))
    expect(power).toBeCloseTo((E(h) - E(-h)) / (2 * h), 5)
  },
)
