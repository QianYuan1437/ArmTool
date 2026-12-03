// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Kinematics } from '../src/core/kinematics'
import { parseDH, fromURDF, urdfTree } from '../src/core/models'
import { inverse, sampleMotion } from '../src/core/motion'
import { packStages, BATCH } from '../src/core/batch'
import { Matrix4 } from 'three'
const robot = (t) => new Kinematics(parseDH(t))
it('uses post-joint a and alpha for standard DH', () => {
  const k = robot('1,90,0.2,0,-180,180\n2,0,0,0,-180,180')
  const p = k.fk([Math.PI / 2, Math.PI / 2]).p
  ;[0, 1, 2.2].forEach((v, i) => expect(p[i]).toBeCloseTo(v, 10))
})
const xml =
  '<robot name="test"><link name="root"/><link name="rail"/><link name="tcp"/><joint name="slide" type="prismatic"><parent link="root"/><child link="rail"/><origin rpy="0 0 1.5707963267948966"/><axis xyz="1 0 0"/><limit lower="-1" upper="1"/></joint><joint name="tool" type="fixed"><parent link="rail"/><child link="tcp"/><origin xyz="0 0 .2"/></joint></robot>'
it('preserves rotated prismatic axes, a fixed tool and joint limits in IK', async () => {
  const k = new Kinematics(fromURDF(urdfTree(xml), 'tcp'))
  const target = k.fk([0.6])
  expect(target.p[1]).toBeCloseTo(0.6)
  expect(target.p[2]).toBe(0.2)
  const result = await inverse(k, target, [0], 'LM', 'cpu')
  expect(result.best.converged).toBe(true)
  expect(result.best.q[0]).toBeCloseTo(0.6, 4)
  target.p[1] = 2
  expect((await inverse(k, target, [0], 'LM', 'cpu')).best.converged).toBe(
    false,
  )
})
it('rejects broken graphs and invalid DH', () => {
  expect(() =>
    urdfTree(xml.replace('child link="tcp"', 'child link="missing"')),
  ).toThrow()
  expect(() => parseDH('nan,2,3,4,5,6')).toThrow()
})
for (const name of ['panda', 'sr3']) {
  it(name + ' accelerator input layout reproduces CPU FK', () => {
    const s = JSON.parse(
        readFileSync('public/models/' + name + '/robot.json', 'utf8'),
      ),
      k = new Kinematics(s)
    const qs = [k.home, k.lower, k.upper],
      data = packStages(s, qs)
    qs.forEach((q, i) => {
      const acc = new Matrix4()
      for (let d = 0; d < k.n + 2; d++)
        acc.multiply(
          new Matrix4().fromArray(data, 16 * (d * BATCH + i)).transpose(),
        )
      const ref = k.fk(q)
      for (let j = 0; j < 3; j++) {
        expect(acc.elements[12 + j]).toBeCloseTo(ref.p[j], 5)
        for (let c = 0; c < 3; c++)
          expect(acc.elements[c * 4 + j]).toBeCloseTo(ref.R[3 * j + c], 5)
      }
    })
  })
}
for (const type of ['doubleS', 'quintic', 'trapezoid'])
  it(type + ' interpolates waypoint endpoints at the requested times', () => {
    const { samples, times } = sampleMotion(
      [
        [0, 1],
        [2, 0],
        [1, -2],
      ],
      2,
      type,
    )
    expect(samples.length).toBe(121)
    expect(times[60]).toBe(2)
    expect(samples[60][0]).toBeCloseTo(2)
    expect(samples.at(-1)[1]).toBeCloseTo(-2)
  })
