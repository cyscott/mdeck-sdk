// npm only packs files inside the package. Never copy playtest output or dependencies.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'

const source = new URL('../templates/link-coop/', import.meta.url)
const target = new URL('../packages/cli/dist/templates/link-coop/', import.meta.url)
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
for (const file of ['build.mjs', 'cartridge.json', 'cover.svg', 'game.ts', 'index.html', 'package.json'])
  copyFileSync(new URL(file, source), new URL(file, target))
