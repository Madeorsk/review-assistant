import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: { outDir: '../mod/plugin/server/web', emptyOutDir: true },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:7357', ws: true } } },
  test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'] },
})
