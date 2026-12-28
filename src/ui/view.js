import * as T from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { jointFrames } from './joint-frames'
import { viewBall } from './view-ball'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

const v = (p) => new T.Vector3(...p)
const material = (color) =>
  new T.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.17 })
function setPose(o, { p, R }) {
  o.matrixAutoUpdate = false
  o.matrix.set(
    R[0],
    R[1],
    R[2],
    p[0],
    R[3],
    R[4],
    R[5],
    p[1],
    R[6],
    R[7],
    R[8],
    p[2],
    0,
    0,
    0,
    1,
  )
  o.matrixWorldNeedsUpdate = true
}
function dispose(o) {
  o.traverse((n) => {
    n.geometry?.dispose()
    for (const m of [].concat(n.material || [])) {
      for (const prop of Object.values(m)) if (prop?.isTexture) prop.dispose()
      m.dispose()
    }
  })
}
function resolveFile(path, files) {
  const normalized = path.replace(/^package:\/\//, '').replaceAll('\\', '/')
  const byPath = files.filter(
    (f) =>
      (f.webkitRelativePath || f.name).endsWith('/' + normalized) ||
      (f.webkitRelativePath || f.name) === normalized,
  )
  const matches = byPath.length
    ? byPath
    : files.filter((f) => f.name === normalized.split('/').pop())
  return matches.length === 1 ? matches[0] : null
}
async function visual(desc, files) {
  const mat = material(new T.Color(...desc.rgba.slice(0, 3)))
  let o
  if (desc.kind === 'box') o = new T.Mesh(new T.BoxGeometry(...desc.size), mat)
  if (desc.kind === 'sphere')
    o = new T.Mesh(new T.SphereGeometry(desc.size[0], 24, 16), mat)
  if (desc.kind === 'cylinder') {
    const [r, h] = desc.size
    o = new T.Mesh(
      new T.CylinderGeometry(r, r, h, 32).rotateX(Math.PI / 2),
      mat,
    )
  }
  if (desc.kind === 'mesh') {
    const file = resolveFile(desc.file, files)
    if (!file) throw Error(desc.file)
    const buffer = await file.arrayBuffer(),
      ext = file.name.split('.').pop().toLowerCase()
    const manager = new T.LoadingManager()
    const urls = []
    manager.setURLModifier((path) => {
      if (/^(blob:|data:)/.test(path)) return path
      const f = resolveFile(decodeURIComponent(path), files)
      if (!f) throw Error(path)
      const url = URL.createObjectURL(f)
      urls.push(url)
      return url
    })
    try {
      if (ext === 'stl') {
        const { STLLoader } = await import('three/addons/loaders/STLLoader.js')
        o = new T.Mesh(new STLLoader().parse(buffer), mat)
      } else if (ext === 'obj') {
        const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
        o = new OBJLoader().parse(new TextDecoder().decode(buffer))
      } else if (ext === 'dae') {
        const { ColladaLoader } = await import(
          'three/addons/loaders/ColladaLoader.js'
        )
        o = new ColladaLoader(manager).parse(
          new TextDecoder().decode(buffer),
          '',
        ).scene
      } else if (ext === 'glb' || ext === 'gltf')
        o = (await new GLTFLoader(manager).parseAsync(buffer, '')).scene
      else throw Error(desc.file)
      o.scale.multiply(v(desc.scale))
    } finally {
      for (const url of urls) setTimeout(() => URL.revokeObjectURL(url), 2000)
    }
  }
  const group = new T.Group()
  group.matrixAutoUpdate = false
  group.matrix.fromArray(desc.matrix)
  group.add(o)
  return group
}
export class ArmView {
  constructor(el) {
    this.el = el
    this.scene = new T.Scene()
    this.camera = new T.PerspectiveCamera(34, 1, 0.001, 200)
    this.camera.up.set(0, 0, 1)
    this.renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    el.prepend(this.renderer.domElement)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.addEventListener('change', () => this.render())
    this.controls.maxPolarAngle = Math.PI * 0.95
    this.scene.add(new T.HemisphereLight(0xffffff, 0x8495aa, 2.3))
    const key = new T.DirectionalLight(0xfffaf0, 2.7)
    key.position.set(2, -3, 4)
    this.scene.add(key)
    // Fade the 100 mm reference grid near the horizon. Derivatives keep lines
    // about one screen pixel wide regardless of zoom or viewing angle.
    this.grid = new T.Mesh(
      new T.PlaneGeometry(12, 12),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        uniforms: { strength: { value: 0.4 } },
        vertexShader: `
        varying vec2 ground;
        void main(){
          ground=position.xy;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
        fragmentShader: `
        varying vec2 ground;
        uniform float strength;
        void main(){
          vec2 uv=ground*10.;
          vec2 delta=max(fwidth(uv),vec2(0.00001));
          vec2 dist=abs(fract(uv-0.5)-0.5)/delta;
          float grid=1.-smoothstep(0.,1.,min(dist.x,dist.y));
          float fade=(1.-smoothstep(0.7,2.5,length(ground)))
            *(1.-smoothstep(0.15,0.6,max(delta.x,delta.y)));
          gl_FragColor=vec4(0.45,0.56,0.69,strength*grid*fade);
        }`,
      }),
    )
    this.grid.position.z = -0.003
    this.scene.add(this.grid, new T.AxesHelper(0.17))
    const surface = document.createElement('canvas')
    surface.width = surface.height = 128
    const ctx = surface.getContext('2d')
    const fade = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    fade.addColorStop(0, '#16264075')
    fade.addColorStop(0.55, '#16264023')
    fade.addColorStop(1, '#16264000')
    ctx.fillStyle = fade
    ctx.fillRect(0, 0, 128, 128)
    this.contact = new T.Mesh(
      new T.PlaneGeometry(0.46, 0.4),
      new T.MeshBasicMaterial({
        map: new T.CanvasTexture(surface),
        transparent: true,
        depthWrite: false,
      }),
    )
    this.contact.position.z = -0.001
    this.scene.add(this.contact)
    this.tcp = new T.AxesHelper(0.1)
    this.scene.add(this.tcp)
    this.path = new T.Line(
      new T.BufferGeometry(),
      new T.LineBasicMaterial({
        color: 0xd05b39,
        transparent: true,
        opacity: 0.46,
      }),
    )
    this.traversed = new T.Line(
      new T.BufferGeometry(),
      new T.LineBasicMaterial({ color: 0xd05b39 }),
    )
    this.path.add(this.traversed)
    this.scene.add(this.path)
    this.target = new T.Group()
    this.target.add(
      new T.Mesh(new T.SphereGeometry(1, 20, 16), material(0xf2a237)),
      new T.AxesHelper(4),
    )
    this.target.visible = false
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement)
    this.gizmo.setSize(0.78)
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.controls.enabled = !e.value
    })
    this.gizmo.addEventListener('objectChange', () =>
      this.onTarget?.(this.target.position, this.target.rotation),
    )
    this.gizmo.addEventListener('change', () => this.render())
    this.target.rotation.order = 'ZYX'
    this.scene.add(this.target, this.gizmo.getHelper())
    this.paintBall = viewBall(
      document.querySelector('#viewBall'),
      this.camera,
      this.controls,
      () => document.querySelector('#fit').click(),
      () => this.onAxes?.(),
    )
    this.framesUI = jointFrames(this)
    new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight
      if (w && h) {
        this.renderer.setSize(w, h, false)
        this.camera.aspect = w / h
        this.camera.updateProjectionMatrix()
        this.render()
      }
    }).observe(el)
  }
  async model(kin, dir, files, frames) {
    const group = new T.Group(),
      nodes = Array.from({ length: kin.n + 1 }, () => new T.Group())
    group.add(...nodes)
    const missing = []
    if (dir)
      await Promise.all(
        kin.spec.links.map(async (l) => {
          const mesh = (await new GLTFLoader().loadAsync(dir + l.file)).scene
          mesh.traverse((part) => {
            if (!part.isMesh) return
            const geometry = part.geometry
            if (!geometry.attributes.normal) {
              geometry.scale(1000, 1000, 1000)
              part.geometry = toCreasedNormals(geometry, Math.PI / 5).scale(
                0.001,
                0.001,
                0.001,
              )
              if (part.geometry !== geometry) geometry.dispose()
            }
            const colors = part.geometry.attributes.color
            if (colors) {
              const out = [],
                color = new T.Color()
              for (let i = 0; i < colors.count; i++) {
                color.setRGB(
                  colors.getX(i),
                  colors.getY(i),
                  colors.getZ(i),
                  T.SRGBColorSpace,
                )
                out.push(color.r, color.g, color.b)
              }
              part.geometry.setAttribute(
                'color',
                new T.Float32BufferAttribute(out, 3),
              )
            }
            part.material.dispose()
            part.material = new T.MeshStandardMaterial({
              vertexColors: !!colors,
              roughness: 0.43,
              metalness: 0.04,
            })
          })
          nodes[l.joint + 1].add(mesh)
        }),
      )
    else
      for (const desc of kin.spec.visuals || []) {
        try {
          nodes[desc.frame].add(await visual(desc, files))
        } catch (e) {
          missing.push(e.message)
        }
      }
    const skeleton = !dir && (!kin.spec.visuals.length || missing.length)
    if (this.group) {
      this.scene.remove(this.group)
      dispose(this.group)
    }
    this.contact.visible = !!dir
    this.kin = kin
    this.axisSelection = null
    this.framesUI.cancel()
    this.group = group
    this.nodes = nodes
    this.scene.add(group)
    this.bones = []
    if (skeleton) {
      for (let i = 0; i <= kin.n; i++) {
        const bone = new T.Mesh(
          new T.CylinderGeometry(1, 1, 1, 16),
          material(0x465883),
        )
        const dot = new T.Mesh(
          new T.SphereGeometry(1, 20, 12),
          material(0xe7a440),
        )
        group.add(bone, dot)
        this.bones.push({ bone, dot })
      }
    }
    this.setPath([])
    this.pose(frames)
    this.fit(frames)
    return missing
  }
  fit(f, angle = 'iso') {
    const box = new T.Box3().setFromObject(this.group)
    for (const p of [...f.jointPos, f.ee.p]) box.expandByPoint(v(p))
    const center = box.getCenter(new T.Vector3())
    const span = Math.max(0.12, box.getSize(new T.Vector3()).length())
    this.target.scale.setScalar(span * 0.018)
    this.controls.target.copy(center)
    const directions = {
      iso: [1, -1.72, 0.88],
      front: [0, -1, 0],
      side: [1, 0, 0],
      top: [0, -0.0001, 1],
    }
    const direction = new T.Vector3(...directions[angle]).normalize()
    const narrow = this.el.clientWidth < 480
    const distance =
      ((angle === 'iso' && !narrow ? 1.58 : 1.86) * span) /
      Math.min(1, this.camera.aspect)
    this.camera.position.copy(center).addScaledVector(direction, distance)
    this.camera.near = span / 1000
    this.camera.far = span * 120
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.render()
  }
  pose(f) {
    this.frames = f
    f.links.forEach((p, i) => setPose(this.nodes[i], p))
    setPose(this.tcp, f.ee)
    const pts = [f.links[0].p, ...f.jointPos, f.ee.p].map(v)
    const radius = Math.max(
      0.0001,
      pts.reduce((s, p, i) => s + (i ? p.distanceTo(pts[i - 1]) : 0), 0) *
        0.018,
    )
    this.bones.forEach(({ bone, dot }, i) => {
      const a = pts[i],
        b = pts[i + 1],
        axis = b.clone().sub(a)
      bone.position.copy(a).lerp(b, 0.5)
      bone.scale.set(radius, axis.length(), radius)
      if (axis.lengthSq())
        bone.quaternion.setFromUnitVectors(
          new T.Vector3(0, 1, 0),
          axis.normalize(),
        )
      dot.position.copy(b)
      dot.scale.setScalar(radius * 1.65)
    })
    // Commit the 3D pose in the same paint as the timeline and joint values.
    if (this.request) cancelAnimationFrame(this.request)
    this.request = 0
    this.paint()
  }
  targetMode(visible, mode) {
    this.target.visible = visible
    if (visible && mode) {
      this.gizmo.setMode(mode)
      this.gizmo.attach(this.target)
    } else this.gizmo.detach()
    this.render()
  }
  setTarget(p, rpy) {
    this.target.position.fromArray(p)
    this.target.rotation.set(...rpy, 'ZYX')
    this.render()
  }
  setPath(poses) {
    this.path.visible = this.showTrail && poses.length > 1
    this.path.geometry.dispose()
    this.path.geometry = new T.BufferGeometry().setFromPoints(
      poses.map((p) => v(p.p)),
    )
    this.traversed.geometry.dispose()
    this.traversed.geometry = this.path.geometry.clone()
    this.seekPath(0)
  }
  seekPath(index) {
    this.traversed.geometry.setDrawRange(0, index + 1)
    this.render()
  }
  render() {
    if (this.request) return
    this.request = requestAnimationFrame(() => {
      this.request = 0
      this.paint()
    })
  }
  paint() {
    if (!this.el.clientWidth) return
    this.renderer.render(this.scene, this.camera)
    this.paintBall?.()
    this.framesUI.paint()
  }
}
