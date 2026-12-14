import { validMultiplayer } from '#validator'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const templates = ['minimal-2d', 'velocity-racer', 'horizon-flight', 'stage-3d', 'link-coop']
const root = fileURLToPath(new URL('../../templates/', import.meta.url))
const exists = async path => fs.stat(path).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e })

async function fallback(target) {
  const files = {
    'index.html': `<!doctype html><meta charset="utf-8"><title>MD-01 • Rally</title>
<style>body{background:#111;color:white;text-align:center}canvas{max-width:100%;background:#172436}</style>
<canvas width="640" height="480"></canvas><p>← → Move the paddle. Keep the ball in play!</p><script src="main.js"></script>`,
    'main.js': `const pen = document.querySelector('canvas').getContext('2d')
const keys = new Set()
addEventListener('keydown', e => keys.add(e.key))
addEventListener('keyup', e => keys.delete(e.key))
let x = 320, y = 180, dx = 3, dy = 3, paddle = 270, score = 0
function frame() {
  paddle = Math.max(0, Math.min(540, paddle + 6 * (keys.has('ArrowRight') - keys.has('ArrowLeft'))))
  x += dx; y += dy
  if (x < 5 || x > 635) dx *= -1
  if (y < 5) dy = 3
  if (dy > 0 && y >= 435 && y <= 445 && x >= paddle && x <= paddle + 100) { dy = -3; score++ }
  if (y > 480) { y = 180; score = 0 }
  pen.clearRect(0, 0, 640, 480)
  pen.fillStyle = '#20fbd3'; pen.fillRect(paddle, 440, 100, 10)
  pen.fillStyle = '#ffcf30'; pen.fillRect(x - 5, y - 5, 10, 10)
  pen.font = '20px monospace'; pen.fillText('RALLY ' + score, 20, 30)
  requestAnimationFrame(frame)
}
frame()`,
    'cover.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256" fill="#172436"/><path fill="#20fbd3" d="M68 198h120v16H68z"/><circle cx="140" cy="82" r="22" fill="#ffcf30"/></svg>',
    'cartridge.json': JSON.stringify({ id: 'arcade-rally', title: 'Arcade Rally', creator: 'Independent', version: '1.0.0', entry: 'index.html', artwork: 'cover.svg', sdkRequired: '0.2.0', saveSchema: 1 }),
  }
  for (const [name, data] of Object.entries(files)) await fs.writeFile(join(target, name), data + '\n', { flag: 'wx' })
}

export async function scaffoldGame({ targetDir, template = 'minimal-2d', title, id }) {
  if (!templates.includes(template)) throw Error(`Unknown template: ${template}`)
  if (id !== undefined && !/^[a-z0-9][a-z0-9._-]*$/i.test(id)) throw Error('Invalid cartridge ID')
  const target = resolve(targetDir)
  const packaged = fileURLToPath(new URL(`./dist/templates/${template}/`, import.meta.url))
  const source = await exists(join(root, template, 'cartridge.json')) ? join(root, template) : packaged
  const builtIn = !await exists(join(source, 'cartridge.json'))
  if (template === 'link-coop') {
    if (builtIn) throw Error('Missing link-coop template; reinstall the CLI')
    const cart = JSON.parse(await fs.readFile(join(source, 'cartridge.json'), 'utf8'))
    if (!validMultiplayer(id ?? cart.gameId, cart.multiplayer)) throw Error('Invalid MD-Link game ID or capability')
  }
  await fs.mkdir(target, { recursive: true })
  if (!(await fs.lstat(target)).isDirectory() || (await fs.readdir(target)).length) throw Error('Target must be an empty directory, not a link')
  if (builtIn) await fallback(target)
  else {
    for (const name of await fs.readdir(source)) {
      await fs.cp(join(source, name), join(target, name), { recursive: true, force: false, errorOnExist: true,
        filter: async path => !/(^|\/)(node_modules|dist|stage|\.git)$/.test(path) && !(await fs.lstat(path)).isSymbolicLink() })
    }
  }
  const path = join(target, 'cartridge.json')
  const cart = JSON.parse(await fs.readFile(path, 'utf8'))
  if (title !== undefined) cart.title = title
  if (id !== undefined) {
    if ('gameId' in cart) { cart.gameId = id; cart.releaseId = `${id}-001` }
    if ('id' in cart || !cart.gameId) cart.id = id
  }
  await fs.writeFile(path, JSON.stringify(cart, null, 2) + '\n')
  return { targetDir: target, template: builtIn ? 'minimal-2d' : template, builtIn, title: cart.title, id: cart.id ?? cart.gameId }
}
