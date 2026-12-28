import { Vector3, Raycaster, Vector2 } from 'three'

const hues = ['#d9433d', '#12845f', '#296ddd']
const vec = (a) => new Vector3(...a)
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// Use the very same link transform and camera as the mesh. Drawing in screen
// space keeps the short local axes readable through opaque link housings.
export function jointFrames(view) {
  const layer = document.createElement('canvas')
  layer.className = 'jointOverlay'
  layer.setAttribute('aria-hidden', 'true')
  view.el.append(layer)
  const ctx = layer.getContext('2d'),
    canvas = view.renderer.domElement
  let handles = [],
    drag = null
  const project = (p) => {
    const v = p.clone().project(view.camera)
    return new Vector2(
      ((v.x + 1) * layer.clientWidth) / 2,
      ((1 - v.y) * layer.clientHeight) / 2,
    )
  }
  function line(a, b, color, width) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function arrow(a, b, color, title) {
    const d = b.clone().sub(a),
      length = d.length()
    if (length < 4) return
    d.normalize()
    const tail = b.clone().addScaledVector(d, -5)
    const side = new Vector2(-d.y, d.x)
    ctx.lineCap = 'round'
    line(a, b, '#ffffffdd', 4)
    line(a, b, color, 2)
    for (const sign of [-1, 1])
      line(b, tail.clone().addScaledVector(side, sign * 2.6), color, 2)
    if (title && length > 12) {
      const c = b.clone().addScaledVector(d, 8)
      ctx.lineWidth = 3
      ctx.strokeStyle = '#fff'
      ctx.strokeText(title, c.x, c.y)
      ctx.fillStyle = color
      ctx.fillText(title, c.x, c.y)
    }
  }
  function paint() {
    const w = layer.clientWidth,
      h = layer.clientHeight,
      pixelRatio = Math.min(2, devicePixelRatio)
    handles = []
    if (!w || !h) return
    if (
      layer.width !== Math.round(w * pixelRatio) ||
      layer.height !== Math.round(h * pixelRatio)
    ) {
      layer.width = Math.round(w * pixelRatio)
      layer.height = Math.round(h * pixelRatio)
    }
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const { frames, axisSelection: selection, kin } = view
    if (!frames || (selection == null && !view.dragArm)) return
    const single = Number.isInteger(selection)
    ctx.font = 'bold 10px "Segoe UI",sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const accent = getComputedStyle(layer).getPropertyValue('--seed').trim()
    const badges = []
    for (let j = 0; j < kin.n; j++) {
      if (single && selection !== j) continue
      const { R, p } = frames.links[j + 1],
        origin = vec(p)
      if (origin.clone().project(view.camera).z > 1) continue
      const center = project(origin)
      const near = handles.filter((t) => distance(t.center, center) < 14).length
      const length =
        (single ? 43 : Math.min(32, Math.max(21, h * 0.085))) + near * 10
      const size =
        (2 *
          origin.distanceTo(view.camera.position) *
          Math.tan((view.camera.fov * Math.PI) / 360) *
          length) /
        h
      const ends = hues.map((_, k) =>
        project(
          origin
            .clone()
            .addScaledVector(new Vector3(R[k], R[k + 3], R[k + 6]), size),
        ),
      )

      const axis = vec(frames.jointAxis[j]),
        linear = kin.spec.joint_types?.[j] === 'prismatic'
      if (selection === null) {
        handles.push({ center, axis, origin, linear, j, size, length })
        continue
      }
      // Show the actual degree of freedom, including non-Z URDF axes.
      if (single && view.dragArm) {
        if (linear) {
          arrow(
            center,
            project(origin.clone().addScaledVector(axis, 1.35 * size)),
            accent,
            '',
          )
        } else {
          const u = new Vector3()
            .crossVectors(
              axis,
              Math.abs(axis.z) < 0.9
                ? new Vector3(0, 0, 1)
                : new Vector3(1, 0, 0),
            )
            .normalize()
          const v = new Vector3().crossVectors(axis, u)
          ctx.beginPath()
          for (let k = 0; k <= 64; k++) {
            const angle = (Math.PI * k) / 32
            const pt = project(
              origin
                .clone()
                .addScaledVector(u, Math.cos(angle) * size * 0.78)
                .addScaledVector(v, Math.sin(angle) * size * 0.78),
            )
            ctx.lineTo(pt.x, pt.y)
          }
          ctx.setLineDash([4, 3])
          ctx.strokeStyle = accent
          ctx.lineWidth = 1.6
          ctx.stroke()
          ctx.setLineDash([])
        }
      }
      for (let k = 0; k < 3; k++)
        arrow(center, ends[k], hues[k], single ? 'XYZ'[k] : '')
      // With coaxial or intersecting joints the origins can coincide. Offset
      // their pick labels independently, keeping each axis at its real origin.
      const badge = center.clone()
      // Search outward if multiple origins project to the same screen pixels.
      for (let k = 0; k < 48; k++) {
        const angle = (near ? Math.PI / 4 : Math.PI * 1.25) + (k * Math.PI) / 4
        const radius = 23 + Math.floor(k / 8) * 14
        badge
          .copy(center)
          .add(new Vector2(Math.cos(angle) * radius, Math.sin(angle) * radius))
        if (
          badge.x < 11 ||
          badge.x > w - 11 ||
          badge.y < 11 ||
          badge.y > h - 11
        )
          continue
        if (badges.every((b) => distance(b.badge, badge) > 22)) break
      }
      badges.push({ center, badge, j })
      handles.push({
        center,
        badge,
        ends,
        axis,
        origin,
        linear,
        j,
        size,
        length,
      })
    }
    // Paint labels last so adjacent XYZ arrows do not obscure the pick targets.
    for (const { center, badge, j } of badges) {
      line(center, badge, '#526583aa', 1)
      ctx.beginPath()
      ctx.arc(center.x, center.y, 3, 0, Math.PI * 2)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(badge.x, badge.y, 10, 0, Math.PI * 2)
      ctx.fillStyle = single || drag?.j === j ? accent : '#263654'
      ctx.fill()
      ctx.lineWidth = 1.4
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.fillText('J' + (j + 1), badge.x, badge.y)
    }
  }
  function hit(point) {
    const label = handles.find((t) => t.badge && distance(t.badge, point) <= 11)
    if (label) return label
    const nearest = handles
      .filter((t) => t.badge)
      .map((t) => ({
        t,
        d: Math.min(
          distance(t.badge, point),
          ...t.ends.map((b) => distance(b, point)),
        ),
      }))
      .sort((a, b) => a.d - b.d)[0]
    if (nearest?.d < 13) return nearest.t
    if (
      handles.length === 1 &&
      handles[0].badge &&
      distance(point, handles[0].center) < handles[0].length
    )
      return handles[0]
    const ray = new Raycaster()
    ray.setFromCamera(
      new Vector2(
        (2 * point.x) / layer.clientWidth - 1,
        1 - (2 * point.y) / layer.clientHeight,
      ),
      view.camera,
    )
    const part = ray.intersectObject(view.group, true)[0]?.object
    for (let o = part; o; o = o.parent) {
      const j = view.nodes.indexOf(o) - 1
      if (j >= 0) return handles.find((t) => t.j === j)
      const b = view.bones.findIndex(({ bone, dot }) => o === bone || o === dot)
      if (b >= 0)
        return handles.find(
          (t) => t.j === Math.max(0, b - (o === view.bones[b].bone ? 1 : 0)),
        )
    }
    return handles.find((t) => t.badge && distance(point, t.center) < 14)
  }
  function down(e) {
    if (drag) {
      e.stopImmediatePropagation()
      return
    }
    if (
      !view.dragArm ||
      !handles.length ||
      !e.isPrimary ||
      e.button !== 0 ||
      view.gizmo.dragging
    )
      return
    const rect = canvas.getBoundingClientRect(),
      pt = new Vector2(e.clientX - rect.left, e.clientY - rect.top)
    // Leave the IK target handles to TransformControls.
    if (view.gizmo.object) {
      view.gizmo.pointerHover({
        x: (pt.x / rect.width) * 2 - 1,
        y: 1 - (pt.y / rect.height) * 2,
        button: 0,
      })
      if (
        view.gizmo.axis &&
        !handles.some((t) => t.badge && distance(pt, t.badge) <= 11)
      )
        return
    }
    const t = hit(pt)
    if (!t) return
    e.stopImmediatePropagation()
    canvas.setPointerCapture(e.pointerId)
    const { center, axis, origin, size, length, j, linear } = t
    const projected = project(origin.clone().addScaledVector(axis, size)).sub(
      center,
    )
    const facing = axis.dot(
      view.camera.position.clone().sub(origin).normalize(),
    )
    let direction
    if (linear)
      direction =
        projected.length() > 3 ? projected.normalize() : new Vector2(0, -1)
    else if (Math.abs(facing) > 0.35 && distance(pt, center) > 8) {
      const r = pt.clone().sub(center)
      direction = new Vector2(r.y, -r.x)
        .normalize()
        .multiplyScalar(Math.sign(facing))
    } else direction = new Vector2(-projected.y, projected.x).normalize()
    if (direction.length() < 0.01) direction.set(1, 0)
    drag = {
      j,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      direction,
      scale: linear ? size / length : Math.PI / 240,
    }
    view.onGrab?.(j)
    view.render()
  }
  function move(e) {
    if (!drag || drag.id !== e.pointerId) return
    e.stopImmediatePropagation()
    const delta = new Vector2(e.clientX - drag.x, e.clientY - drag.y)
    view.onAdjust?.(drag.j, delta.dot(drag.direction) * drag.scale)
  }
  function release(e) {
    if (!drag || drag.id !== e.pointerId) return
    if (e.type === 'pointerup') move(e)
    drag = null
    view.render()
  }
  canvas.addEventListener('pointerdown', down, true)
  canvas.addEventListener('pointermove', move, true)
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(event, release, true)
  return {
    paint,
    cancel() {
      drag = null
    },
  }
}
