import { it, expect, vi } from 'vitest'
import { checkUpdate } from '../desktop/updates.cjs'

const response = (tag_name, extra) => ({
  ok: true,
  json: async () => ({ tag_name, ...extra }),
})
it('compares numeric components and never suggests a downgrade', async () => {
  expect(
    (await checkUpdate('0.9.9', async () => response('v0.10.0'))).available,
  ).toBe(true)
  expect(
    (await checkUpdate('1.0.0', async () => response('v0.10.0'))).available,
  ).toBe(false)
})
it('uses the published manifest if the API is unavailable or invalid', async () => {
  for (const first of [
    { ok: false },
    response('v9.0.0-beta'),
    response('v2.0.0', { draft: true }),
    response('v2.0.0', { prerelease: true }),
  ]) {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValue(response('v0.4.0'))
    await expect(checkUpdate('0.4.0', fetch)).resolves.toEqual({
      latest: '0.4.0',
      cached: true,
      available: false,
    })
    expect(fetch.mock.calls[1][0]).toMatch(/github\.io\/ArmTool\/latest\.json$/)
  }
  await expect(
    checkUpdate('0.4.0', async () => {
      throw Error()
    }),
  ).rejects.toThrow()
})
