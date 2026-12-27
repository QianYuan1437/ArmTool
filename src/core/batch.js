import { Quaternion, Vector3, Matrix4 } from 'three'
export const BATCH = 64
const fromPose = (p, [w, x, y, z]) =>
  new Matrix4()
    .makeRotationFromQuaternion(new Quaternion(x, y, z, w))
    .setPosition(...p)
export function packStages(s, samples) {
  const stages = s.ndof + 2
  const data = new Float32Array(stages * BATCH * 16)
  const origins = s.body_pos.map((p, i) => fromPose(p, s.body_quat[i]))
  const axes = s.joint_axis.map((v) => new Vector3(...v).normalize())
  const base = fromPose(s.base_pos, s.base_quat),
    tool = fromPose(s.ee_pos, s.ee_quat)
  const local = new Matrix4(),
    motion = new Matrix4()
  function write(m, i, b) {
    const at = (i * BATCH + b) * 16
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 4; c++) data[at + r * 4 + c] = m.elements[c * 4 + r]
  }
  for (let b = 0; b < BATCH; b++) {
    const q = samples[Math.min(b, samples.length - 1)]
    write(base, 0, b)
    for (let i = 0; i < s.ndof; i++) {
      const axis = axes[i]
      if (s.joint_types?.[i] === 'prismatic')
        motion.makeTranslation(axis.x * q[i], axis.y * q[i], axis.z * q[i])
      else motion.makeRotationAxis(axis, q[i])
      write(local.multiplyMatrices(origins[i], motion), i + 1, b)
    }
    write(tool, stages - 1, b)
  }
  return data
}

const vertex = `#version 300 es
void main() {
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(p*2.0-1.0,0,1);
}`
const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D stages;
uniform int depth;
out vec4 row;
void main() {
  int b=int(gl_FragCoord.y);
  mat4 acc=mat4(1.);
  for(int j=0;j<depth;j++) {
    int y=j*64+b;
    mat4 next=mat4(texelFetch(stages,ivec2(0,y),0),texelFetch(stages,ivec2(1,y),0),
                   texelFetch(stages,ivec2(2,y),0),texelFetch(stages,ivec2(3,y),0));
    acc=next*acc;
  }
  row=acc[int(gl_FragCoord.x)];
}`
export class GpuFK {
  constructor(preference) {
    const gl = document.createElement('canvas').getContext('webgl2', {
      powerPreference: preference,
      failIfMajorPerformanceCaveat: true,
      antialias: false,
    })
    if (!gl || !gl.getExtension('EXT_color_buffer_float'))
      throw Error('当前驱动未提供 WebGL2 浮点计算')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    this.label = ext
      ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
      : 'WebGL2 GPU'
    if (/swiftshader|llvmpipe|software rasterizer/i.test(this.label))
      throw Error('检测到软件光栅器，请选 CPU')
    this.gl = gl
    const program = gl.createProgram()
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const sh = gl.createShader(kind)
      gl.shaderSource(sh, source)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(sh))
      gl.attachShader(program, sh)
      gl.deleteShader(sh)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    this.depth = gl.getUniformLocation(program, 'depth')
    this.input = gl.createTexture()
    const target = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, target)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 4, BATCH)
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      target,
      0,
    )
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('GPU 浮点输出不可用')
    gl.bindTexture(gl.TEXTURE_2D, this.input)
    for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, param, gl.NEAREST)
  }
  run(data, stages) {
    const gl = this.gl
    if (gl.isContextLost()) throw Error('GPU 上下文已丢失')
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      4,
      BATCH * stages,
      0,
      gl.RGBA,
      gl.FLOAT,
      data,
    )
    gl.viewport(0, 0, 4, BATCH)
    gl.uniform1i(this.depth, stages)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const output = new Float32Array(BATCH * 16)
    gl.readPixels(0, 0, 4, BATCH, gl.RGBA, gl.FLOAT, output)
    if (gl.getError() !== gl.NO_ERROR) throw Error('GPU 批量 FK 执行失败')
    return output
  }
}
const adapters = new Map(),
  requests = new Map()
let requestId = 0
function npu(data, depth) {
  if (!globalThis.ArmNative) throw Error('HTP 后端仅在 Android 安装包中可用')
  globalThis.armTileResult = (id, encoded, error) => {
    const request = requests.get(id)
    if (!request) return
    requests.delete(id)
    clearTimeout(request.timer)
    if (error) return request.reject(Error(error))
    try {
      const bytes = atob(encoded)
      if (bytes.length !== BATCH * 16 * Float32Array.BYTES_PER_ELEMENT)
        throw Error()
      request.resolve(
        new Float32Array(Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer),
      )
    } catch {
      request.reject(Error('HTP 返回的位姿数据无效，请切换至 CPU 重试'))
    }
  }
  const bytes = new Uint8Array(data.buffer)
  let encoded = ''
  for (let i = 0; i < bytes.length; i += 8192)
    encoded += String.fromCharCode(...bytes.subarray(i, i + 8192))
  const id = ++requestId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      requests.delete(id)
      reject(Error('HTP 计算超时，请切换至 CPU 重试'))
    }, 30000)
    requests.set(id, { resolve, reject, timer })
    try {
      ArmNative.tile(id, btoa(encoded), depth)
    } catch (e) {
      clearTimeout(timer)
      requests.delete(id)
      reject(e)
    }
  })
}
export async function batchFK(kin, samples, backend) {
  if (backend === 'cpu')
    return { poses: samples.map((q) => kin.fk(q)), device: 'CPU · Float64' }
  let gpu
  if (backend !== 'htp') {
    if (!adapters.has(backend) || adapters.get(backend).gl.isContextLost())
      adapters.set(backend, new GpuFK(backend))
    gpu = adapters.get(backend)
  }
  const poses = []
  for (let start = 0; start < samples.length; start += BATCH) {
    const tile = samples.slice(start, start + BATCH),
      packed = packStages(kin.spec, tile)
    const raw = gpu ? gpu.run(packed, kin.n + 2) : await npu(packed, kin.n + 2)
    for (let b = 0; b < tile.length; b++) {
      const m = raw.subarray(16 * b, 16 * b + 16)
      if (m.length !== 16 || !m.every(Number.isFinite))
        throw Error('加速后端产生无效位姿')
      const pose = {
        p: [m[3], m[7], m[11]],
        R: [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]],
      }
      if (b === 0 || b === tile.length - 1) {
        const ref = kin.fk(tile[b])
        const eps = gpu ? 1e-5 : 0.006
        if (
          pose.p.some(
            (v, i) => Math.abs(v - ref.p[i]) > eps * (1 + Math.abs(ref.p[i])),
          ) ||
          pose.R.some((v, i) => Math.abs(v - ref.R[i]) > eps)
        )
          throw Error('加速后端与 CPU 参考位姿偏差超限')
      }
      poses.push(pose)
    }
  }
  return { poses, device: gpu ? gpu.label : 'Qualcomm QNN HTP · FP16' }
}
