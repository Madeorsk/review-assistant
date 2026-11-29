import { defineConfig, type Plugin } from 'vite'

/**
 * The engine requires `export const register = ...` at the top of the hooks module.
 * The bundler emits `var register = ...` plus a trailing `export { register }`, so this rewrites both.
 */
const engineExport = (): Plugin => ({
  name: 'engine-export',
  renderChunk(code) {
    const declaration = /^(?:var|let|const) register = /m
    const exportList = /^export \{ register \};?\n?/m
    if (!declaration.test(code) || !exportList.test(code)) this.error('register export not found in the bundle')
    return code.replace(declaration, 'export const register = ').replace(exportList, '')
  },
})

export default defineConfig({
  oxc: { jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'Fragment' } },
  plugins: [engineExport()],
  build: {
    outDir: 'plugin/hooks',
    emptyOutDir: false,
    minify: false,
    lib: { entry: 'src/register.tsx', formats: ['es'], fileName: () => 'register.js' },
    rolldownOptions: { external: ['claude-code'] },
  },
})
