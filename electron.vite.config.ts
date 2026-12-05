import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

export default defineConfig({
  // node-pty is a native module: keep it external so it is loaded from node_modules at runtime.
  main: { build: { rollupOptions: { external: ['node-pty'] } } },
  preload: {},
  renderer: {
    root: resolve('src/renderer'),
    plugins: [react()],
    build: { rollupOptions: { input: resolve('src/renderer/index.html') } }
  }
})
