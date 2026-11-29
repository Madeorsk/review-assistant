import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  build: { outDir: '../mcp/dist/web', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:7357' } },
  test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'] },
})
