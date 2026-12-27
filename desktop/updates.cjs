const sources = [
  'https://api.github.com/repos/QianYuan1437/ArmTool/releases/latest',
  'https://qianyuan1437.github.io/ArmTool/latest.json',
]

function parts(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag)
  if (!match) throw Error('无效的稳定版版本号')
  return match.slice(1).map(Number)
}

async function checkUpdate(current, fetch) {
  const installed = parts(current)
  for (const url of sources) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(5000),
        cache: 'no-store',
        credentials: 'omit',
      })
      if (!response.ok) continue
      const data = await response.json()
      if (data.prerelease || data.draft) continue
      const version = parts(data.tag_name)
      const index = version.findIndex((v, i) => v !== installed[i])
      return {
        latest: version.join('.'),
        available: index >= 0 && version[index] > installed[index],
        cached: url !== sources[0],
      }
    } catch {
      // An offline API, rate limit or invalid response can still use the published Pages manifest.
    }
  }
  throw Error('无法读取稳定版信息')
}

module.exports = { checkUpdate }
