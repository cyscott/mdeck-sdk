import { copyFile, writeFile } from 'node:fs/promises'
import { build } from 'vite'
import cart from './cartridge.json' with { type: 'json' }

// Bundle only the factory and its imports. index.html is the trusted preview.
await build({
  publicDir: false,
  build: {
    outDir: 'stage', emptyOutDir: true,
    lib: { entry: 'game.ts', formats: ['es'], fileName: () => 'game.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
await copyFile(cart.artwork, `stage/${cart.artwork}`)
await writeFile('stage/cartridge.json', JSON.stringify({ ...cart, entry: 'game.js' }, null, 2))
