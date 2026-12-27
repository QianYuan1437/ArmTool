import { expect, it } from 'vitest'
import { waypointHistory } from '../src/core/waypoints'

const robot = { home: [0], lower: [-1], upper: [1] }
it('keeps empty paths and rejects corrupt or incompatible saved rows', () => {
  expect(waypointHistory(robot, []).points).toEqual([])
  expect(waypointHistory(robot, [[-1], [1]]).points).toEqual([[-1], [1]])
  for (const bad of [
    null,
    {},
    [[null]],
    [[NaN]],
    [[1.1]],
    [[0, 1]],
    [[]],
    Array(33).fill([0]),
  ])
    expect(waypointHistory(robot, bad).points).toEqual([[0], [0.12]])
})
it('bounds history and discards the redo branch after editing', () => {
  const path = waypointHistory(robot, [])
  for (let i = 0; i < 60; i++) path.edit([[i / 100]])
  for (let i = 0; i < 60; i++) path.undo()
  expect(path.points).toEqual([[0.09]])
  path.redo()
  expect(path.points).toEqual([[0.1]])
  path.edit([])
  expect(path.canRedo).toBe(false)
})
