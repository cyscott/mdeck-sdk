// Build a trusted template project into a clean temporary stage, then validate and pack it.
import { build } from 'vite'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { packMcart } from '@mdeck/validator/node'

const [, , project, output] = process.argv
if (!project || !output) throw Error('Usage: npm run cartridge -- my-game out/my-game.mcart')
const root = resolve(project)
const cart = JSON.parse(await readFile(join(root, 'cartridge.json'), 'utf8'))
const stage = await mkdtemp(join(tmpdir(), 'md01-stage-'))
try {
  await build({
    root, configFile: false, publicDir: false, envFile: false,
    build: {
      outDir: stage, emptyOutDir: true, copyPublicDir: false,
      lib: { entry: resolve(root, cart.entry), formats: ['es'], fileName: () => 'game.js' },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  })
  // Additional game assets should be imported by the entry and bundled by Vite.
  if (!/^[a-zA-Z0-9_-]+\.(svg|png|webp|jpe?g)$/i.test(cart.artwork))
    throw Error('Use a cover file at the project root, such as cover.svg')
  await copyFile(join(root, cart.artwork), join(stage, cart.artwork))
  await writeFile(join(stage, 'cartridge.json'), JSON.stringify({ ...cart, entry: 'game.js', assets: [] }, null, 2))
  await mkdir(dirname(resolve(output)), { recursive: true })
  const result = await packMcart(stage, resolve(output))
  console.log('PASS', result.outPath, result.bytes, 'bytes', result.sha256)
} finally {
  await rm(stage, { recursive: true, force: true })
}
