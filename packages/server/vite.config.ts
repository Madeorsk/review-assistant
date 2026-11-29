import { defineConfig } from 'vite'

export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/index.ts',
    outDir: '../mod/plugin/server',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rolldownOptions: { output: { entryFileNames: 'index.js', banner: '#!/usr/bin/env node' } },
  },
})
