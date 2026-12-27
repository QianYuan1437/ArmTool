import { it, expect, vi, afterEach } from 'vitest'
import { Kinematics } from '../src/core/kinematics'
import { parseDH, demoDH } from '../src/core/models'
import { batchFK } from '../src/core/batch'

const kin = new Kinematics(parseDH(demoDH))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete globalThis.armTileResult
})

it('rejects malformed HTP responses instead of leaving the UI busy', async () => {
  vi.stubGlobal('ArmNative', {
    tile(id) {
      globalThis.armTileResult(id, 'AA==', '')
    },
  })
  await expect(batchFK(kin, [kin.home], 'htp')).rejects.toThrow(/HTP/)
})

it('releases unresponsive HTP requests and ignores late callbacks', async () => {
  vi.useFakeTimers()
  let request
  vi.stubGlobal('ArmNative', {
    tile(id) {
      request = id
    },
  })
  const result = expect(batchFK(kin, [kin.home], 'htp')).rejects.toThrow(/超时/)
  await vi.advanceTimersByTimeAsync(30001)
  await result
  expect(() => globalThis.armTileResult(request, '!', '')).not.toThrow()
  expect((await batchFK(kin, [kin.home], 'cpu')).poses).toHaveLength(1)
})
