const $ = (id) => document.getElementById(id)
const palette = [
  '#316be0',
  '#de6d19',
  '#009483',
  '#9a53c5',
  '#d24773',
  '#638d22',
  '#108ebc',
]
const darkPalette = [
  '#82adff',
  '#ffb366',
  '#41dbc6',
  '#c8a2ff',
  '#ff86ad',
  '#bbdf72',
  '#62d7ff',
]
const metrics = ['位置', '速度', '加速度', '力矩']
const units = [
  ['°', '°/s', '°/s²', 'N·m'],
  ['mm', 'mm/s', 'mm/s²', 'N'],
]
function label(n) {
  if (Math.abs(n) < 1e-10) return '0'
  return Math.abs(n) >= 10000 || Math.abs(n) < 0.001
    ? n.toExponential(1)
    : String(+n.toPrecision(4))
}
function context(canvas, w, h) {
  const scale = Math.min(3, window.devicePixelRatio || 1)
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)
  return ctx
}
export function motionCharts(onSeek) {
  const container = $('analysis'),
    keys = $('jointKeys'),
    plots = $('plots')
  let track,
    spec,
    selected = -1,
    colors,
    visible,
    series
  const linear = (j) => Number(spec.joint_types?.[j] === 'prismatic')
  const factor = (m, j) => (m === 3 ? 1 : linear(j) ? 1000 : 180 / Math.PI)
  const charts = metrics.map((name, m) => {
    const cell = document.createElement('div')
    cell.className = 'motionPlot'
    cell.innerHTML =
      '<div class="plotTitle"><strong></strong><small></small><output></output></div><div class="graph"><canvas></canvas><canvas tabindex="0" role="slider" aria-valuemin="0"></canvas><span hidden>缺少完整的连杆惯性参数</span></div>'
    plots.append(cell)
    const [base, cursor] = cell.querySelectorAll('canvas')
    cursor.setAttribute('aria-label', name + '曲线，左右键逐步回放')
    const chart = { m, cell, base, cursor }
    function drag(e) {
      if (!track || !cursor.hasPointerCapture(e.pointerId)) return
      const x = e.clientX - cursor.getBoundingClientRect().left
      onSeek(
        Math.round(((x - chart.left) / chart.width) * (track.times.length - 1)),
      )
    }
    cursor.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary || !track) return
      cursor.setPointerCapture(e.pointerId)
      drag(e)
    }
    cursor.onpointermove = drag
    cursor.onpointerup = drag
    cursor.onkeydown = (e) => {
      if (!track) return
      const index = {
        Home: 0,
        End: track.times.length - 1,
        ArrowLeft: track.index - 1,
        ArrowRight: track.index + 1,
      }[e.key]
      if (index !== undefined) {
        e.preventDefault()
        onSeek(index)
      }
    }
    return chart
  })
  function paint(chart, style) {
    const { m, cell, base, cursor } = chart,
      data = series[m]
    const w = base.clientWidth,
      h = base.clientHeight
    if (!w || !h) return
    const types = [...new Set(visible.map(linear))].sort()
    const mixed = types.length > 1
    const ctx = context(base, w, h)
    const head = cell.querySelector('strong')
    head.textContent =
      m === 3
        ? (mixed ? '力矩 / 力' : types[0] ? '推力' : '力矩') +
          (data ? ' · 估算' : '')
        : metrics[m]
    cell.querySelector('small').textContent = types
      .map((t) => units[t][m])
      .join(' / ')
    cell.querySelector('span').hidden = !!data
    cursor.setAttribute('aria-valuemax', track.times.length - 1)
    const width = w - (mixed ? 82 : 54),
      left = 42,
      top = 10,
      height = h - 30
    const last = track.times.length - 1
    const x = (i) => left + (i * width) / last
    chart.ctx = context(cursor, w, h)
    Object.assign(chart, { x, width, left, top, height })
    if (!data) return
    const bounds = types.map((type) => {
      let lo = Infinity,
        hi = -Infinity
      for (const j of visible) {
        if (linear(j) !== type) continue
        const k = factor(m, j)
        for (const row of data) {
          const v = row[j] * k
          lo = Math.min(lo, v)
          hi = Math.max(hi, v)
        }
      }
      if (hi - lo < 1e-9) {
        lo -= 1
        hi += 1
      }
      return { lo, hi }
    })
    const y = (i, j) => {
      const { lo, hi } = bounds[types.indexOf(linear(j))]
      return top + height * (1 - (data[i][j] * factor(m, j) - lo) / (hi - lo))
    }
    chart.y = y
    ctx.font = '10px "Segoe UI",sans-serif'
    ctx.textBaseline = 'middle'
    ctx.strokeStyle = style.getPropertyValue('--line')
    ctx.fillStyle = style.getPropertyValue('--muted')
    ctx.lineWidth = 1
    for (const f of [0, 0.5, 1]) {
      const py = top + height * f,
        px = left + width * f
      ctx.beginPath()
      ctx.moveTo(left, py)
      ctx.lineTo(left + width, py)
      ctx.moveTo(px, top)
      ctx.lineTo(px, top + height)
      ctx.stroke()
      bounds.forEach(({ lo, hi }, k) => {
        ctx.textAlign = k ? 'left' : 'right'
        ctx.fillText(
          label(hi - (hi - lo) * f),
          k ? left + width + 4 : left - 5,
          py,
          35,
        )
      })
      ctx.textAlign = f === 1 ? 'right' : f === 0 ? 'left' : 'center'
      ctx.fillText(
        label(track.times[last] * f) + (f === 1 ? ' s' : ''),
        px,
        h - 7,
        width * 0.45,
      )
    }
    ctx.lineJoin = 'round'
    ctx.lineWidth = visible.length === 1 ? 2.2 : 1.6
    for (const j of visible) {
      ctx.strokeStyle = colors[j]
      ctx.beginPath()
      for (let i = 0; i <= last; i++) ctx.lineTo(x(i), y(i, j))
      ctx.stroke()
    }
  }
  function reading(value) {
    return Math.abs(value) < 0.0005 ? '0.000' : value.toFixed(3)
  }
  function update() {
    if (!track || container.hidden || !container.clientWidth) return
    const i = track.index,
      time = track.times[i].toFixed(3) + ' s'
    $('sampleInfo').textContent =
      (track.iterations ? '迭代回放 · ' : '') +
      time +
      '  ·  ' +
      (i + 1) +
      ' / ' +
      track.times.length
    for (const { m, ctx, cell, cursor, x, y, top, height } of charts) {
      if (!ctx) continue
      ctx.clearRect(0, 0, cursor.width, cursor.height)
      cursor.setAttribute('aria-valuenow', i)
      const data = series[m],
        output = cell.querySelector('output')
      output.textContent = ''
      if (!data) {
        cursor.title = '缺少完整的连杆惯性参数'
        cursor.setAttribute('aria-valuetext', time)
        continue
      }
      const readings = visible.map(
        (j) =>
          'J' +
          (j + 1) +
          '  ' +
          reading(data[i][j] * factor(m, j)) +
          ' ' +
          units[linear(j)][m],
      )
      cursor.title = readings.join('\n')
      cursor.setAttribute('aria-valuetext', time + ' ' + readings.join('，'))
      if (selected !== -1) {
        output.textContent = reading(data[i][selected] * factor(m, selected))
        output.style.color = colors[selected]
      }
      const px = x(i)
      ctx.strokeStyle = getComputedStyle(container).color
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(px, top - 4)
      ctx.lineTo(px, top + height + 4)
      ctx.stroke()
      ctx.strokeStyle =
        getComputedStyle(container).getPropertyValue('--surface')
      for (const j of visible) {
        ctx.beginPath()
        ctx.arc(px, y(i, j), 3, 0, Math.PI * 2)
        ctx.fillStyle = colors[j]
        ctx.fill()
        ctx.stroke()
      }
    }
  }
  function render() {
    if (!track || container.hidden || !container.clientWidth) return
    const dark = document.documentElement.dataset.theme === 'dark'
    colors = spec.joint_names.map(
      (_, j) =>
        (dark ? darkPalette : palette)[j] ||
        'hsl(' + j * 137.5 + ' 65% ' + (dark ? 70 : 42) + '%)',
    )
    visible = selected < 0 ? colors.map((_, j) => j) : [selected]
    Array.from(keys.children).forEach((btn, i) => {
      btn.setAttribute('aria-pressed', i - 1 === selected)
      if (i) btn.style.setProperty('--joint', colors[i - 1])
    })
    const style = getComputedStyle(container)
    for (const chart of charts) paint(chart, style)
    update()
  }
  function display(open) {
    container.hidden = !open
    $('curves').setAttribute('aria-expanded', open)
    if (open) render()
  }
  $('foldCharts').onclick = () => display(false)
  new ResizeObserver(render).observe(plots)
  new MutationObserver(render).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  })
  return {
    load(motion, robot) {
      track = motion
      spec = robot
      selected = -1
      series = [
        track.samples,
        track.velocities,
        track.accelerations,
        track.efforts,
      ]
      keys.replaceChildren()
      for (let j = -1; j < spec.ndof; j++) {
        const btn = document.createElement('button')
        btn.textContent = j < 0 ? '全部' : 'J' + (j + 1)
        btn.title = j < 0 ? '显示全部关节' : spec.joint_names[j]
        btn.onclick = () => {
          selected = j === selected ? -1 : j
          render()
        }
        keys.append(btn)
      }
    },
    reset() {
      display(false)
      track = spec = series = null
      // Drop the scale closures so a discarded trajectory can be collected.
      for (const chart of charts) chart.y = chart.x = chart.ctx = null
      keys.replaceChildren()
    },
    update,
    show: () => display(true),
    toggle: () => display(container.hidden),
  }
}
