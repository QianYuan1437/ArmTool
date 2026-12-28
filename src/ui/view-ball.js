import { Spherical, Vector3, MathUtils } from 'three'

// The orbit is Z-up. Spherical uses Y-up internally, so swap axes at its boundary.
export function viewBall(canvas, camera, orbit, fit, toggle) {
  const ctx = canvas.getContext('2d')
  const axes = [
    { name: 'X', dir: new Vector3(1, 0, 0), color: '#b95043' },
    { name: 'Y', dir: new Vector3(0, 1, 0), color: '#338163' },
    { name: 'Z', dir: new Vector3(0, 0, 1), color: '#426db2' },
  ]
  function rotate(dx, dy) {
    const offset = camera.position.clone().sub(orbit.target)
    const s = new Spherical().setFromVector3(
      new Vector3(offset.x, offset.z, -offset.y),
    )
    s.theta -= dx * 0.016
    s.phi = MathUtils.clamp(s.phi - dy * 0.016, 0.02, orbit.maxPolarAngle)
    offset.setFromSpherical(s)
    camera.position
      .copy(orbit.target)
      .add(new Vector3(offset.x, -offset.z, offset.y))
    orbit.update()
  }
  let last
  canvas.onpointerdown = (e) => {
    if (last || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    last = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }
  canvas.onpointermove = (e) => {
    if (last?.id !== e.pointerId) return
    if (!last.moved && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 4)
      return
    last.moved = true
    rotate(e.clientX - last.x, e.clientY - last.y)
    last.x = e.clientX
    last.y = e.clientY
  }
  canvas.onpointerup = (e) => {
    if (last?.id === e.pointerId && !last.moved) toggle()
  }
  canvas.onlostpointercapture = () => {
    last = null
  }
  canvas.ondblclick = fit
  canvas.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!e.repeat) toggle()
      return
    }
    const direction = {
      ArrowUp: [0, -6],
      ArrowDown: [0, 6],
      ArrowLeft: [-6, 0],
      ArrowRight: [6, 0],
    }[e.key]
    if (direction) {
      e.preventDefault()
      rotate(...direction)
    }
  }
  return () => {
    ctx.clearRect(0, 0, 160, 160)
    const inv = camera.quaternion.clone().invert()
    const ends = axes
      .map((a) => ({ ...a, v: a.dir.clone().applyQuaternion(inv) }))
      .sort((a, b) => a.v.z - b.v.z)
    ctx.lineWidth = 4
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = 'bold 21px sans-serif'
    for (const { name, v, color } of ends) {
      const x = 80 + v.x * 52,
        y = 80 - v.y * 52
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(80, 80)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, y, 16, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = 'white'
      ctx.fillText(name, x, y + 1)
    }
  }
}
