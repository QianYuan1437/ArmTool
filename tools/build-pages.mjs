import { build } from 'vite'
import { cp, mkdir } from 'node:fs/promises'
import path from 'node:path'
const out = path.resolve('site-dist')
await build({
  root: 'pages',
  base: './',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true },
})
await mkdir(path.join(out, 'studio'), { recursive: true })
await cp('dist', path.join(out, 'studio'), { recursive: true })
