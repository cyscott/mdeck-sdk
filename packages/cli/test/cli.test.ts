import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { packMcart } from '../../validator/src/node.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { startCartridgeServer } = await import(new URL('../run.mjs', import.meta.url).href)
const bin = fileURLToPath(new URL('../bin/mdeck.mjs', import.meta.url))
function run(...args: string[]) {
  return execFileSync(process.execPath, [bin, ...args], { encoding: 'utf8', stdio: 'pipe' })
}
function reject(code: string, ...args: string[]) {
  assert.throws(() => run(...args), (error: Error & { status: number; stdout: string; stderr: string }) => {
    assert.equal(error.status, 1)
    assert.match(error.stdout + error.stderr, new RegExp(code))
    return true
  })
}

test('CLI limits, init, inspect, validate --json, manifest, pack and publication dry run', async t => {
  const root = await mkdtemp(join(tmpdir(), 'md01-cli-')), dir = join(root, 'game')
  t.after(() => rm(root, { recursive: true, force: true }))
  const limits = run('limits')
  assert.match(limits, /33554432/); assert.match(limits, /E-14/)
  run('init', dir, '--template', 'minimal-2d')
  reject('empty directory', 'init', dir)
  const report = JSON.parse(run('validate', dir, '--json'))
  assert.equal(report.status, 'PASS'); assert.ok(report.metrics.files.length >= 3)
  assert.match(run('inspect', dir), /LARGEST FILES/)
  const m = JSON.parse(run('manifest', dir, '--write'))
  assert.equal(m.format, 1); assert.match(m.assets[0].sha256, /^[0-9a-f]{64}$/)
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')), m)
  const out = join(root, 'game.mcart')
  assert.match(run('pack', dir, '--out', out), /PASS/)
  assert.ok(existsSync(out)); assert.match(run('validate', out), /PASS/)
  assert.match(run('publish-check', dir), /mdeck.games/)
})

test('link-coop builds an isolated playable factory and preserves multiplayer through pack', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'md01-link-template-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  run('init', dir, '--template', 'link-coop')
  assert.match(run('validate', dir), /PASS/)
  // Use the already installed SDK dependencies, never install from the registry in tests.
  await symlink(fileURLToPath(new URL('../../../node_modules', import.meta.url)), join(dir, 'node_modules'), 'dir')
  execFileSync(process.execPath, ['build.mjs'], { cwd: dir, stdio: 'pipe' })
  const stage = join(dir, 'stage'), archive = join(dir, 'garden.mcart')
  const manifest = JSON.parse(run('manifest', stage))
  assert.deepEqual(manifest.multiplayer, { mode: 'coop', maxPlayers: 4 })
  assert.equal(manifest.entry, 'game.js')
  const code = await readFile(join(stage, 'game.js'), 'utf8')
  assert.doesNotMatch(code, /@mdeck|mountDevHarness|WebSocket/)
  assert.match(code, /sendState/)
  assert.match(run('pack', stage, '--out', archive), /PASS/)
  assert.match(run('validate', archive), /PASS/)
  const { createGame } = await import(join(stage, 'game.js'))
  const game = createGame(), sent: unknown[] = [], labels: string[] = []
  const ctx = { canvas: { width: 640, height: 480 }, setTransform() {}, fillRect() {}, beginPath() {},
    arc() {}, fill() {}, clearRect() {}, fillText: (s: string) => labels.push(s) }
  const net = { connected: false, limits: { maxHz: 15 }, peers: [{ id: 'p', state: { x: 100, y: 100 } }],
    sendState: (x: unknown) => sent.push(x) }
  game.mount({ getContext: () => ctx }, {}, { net })
  const tick = () => { game.update(1 / 60, { steer: 1, vertical: 0 }); game.render() }
  tick(); assert.match(labels[0], /SOLO/); assert.equal(sent.length, 0)
  net.connected = true
  tick(); assert.match(labels[2], /LINK ×2/); assert.equal(sent.length, 1)
  game.setPaused(true)
  for (let i = 0; i < 12; i++) tick()
  assert.equal(sent.length, 1)
  game.dispose()
})

test('CLI rejects E-01/E-04/E-07 with exit 1 and refuses invalid builds', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'md01-cli-bad-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  run('init', dir)
  reject('E-01', 'validate', dir, '--compressed-bytes', '33554433')
  const b = Buffer.from('89504e470d0a1a0a0000000d4948445200000800000008000806000000', 'hex')
  await writeFile(join(dir, 'bad.png'), b)
  reject('E-04', 'validate', dir)
  const out = join(dir, 'bad.mcart')
  reject('E-04', 'pack', dir, '--out', out)
  assert.ok(!existsSync(out))
  await rm(join(dir, 'bad.png'))
  await writeFile(join(dir, 'bad.js'), `fetch('https://evil.com')`)
  reject('E-07', 'run', dir, '--no-open'); reject('E-07', 'play', dir, '--no-open')
  reject('E-07', 'validate', dir); reject('E-07', 'publish-check', dir)
  reject('allow-invalid', 'pack', dir, '--allow-invalid')
})

test(
  'Devkit validates sealed bytes, serves only the snapshot, and watches atomic archive replacements',
  { timeout: 15000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'md01-run-')),
      stage = join(root, 'stage'),
      target = join(root, 'demo.mcart')
    t.after(() => rm(root, { recursive: true, force: true }))
    run('init', stage)
    const packed = await packMcart(stage, target)
    await assert.rejects(startCartridgeServer({ target, host: '0.0.0.0', open: false }), /127\.0\.0\.1/)
    const server = await startCartridgeServer({ target, open: false, watch: true })
    t.after(() => server.close())
    assert.equal(server.bootSequenceForced, true)
    assert.equal(server.cartridge.sha256, packed.sha256)
    assert.equal(server.validation.metrics.compressedBytes, packed.bytes)
    const get = (path: string) => fetch(server.url + path)
    const home = await get('/')
    assert.equal(home.status, 200)
    assert.match(await home.text(), /id="boot"/)
    const guest = await get('/guest')
    assert.equal(guest.status, 200)
    const csp = guest.headers.get('content-security-policy')!
    assert.match(csp, /sandbox allow-scripts/)
    for (const key of ['connect-src', 'worker-src', 'frame-src', 'form-action'])
      assert.ok(csp.includes(key + " 'none'"))
    assert.doesNotMatch(csp, /allow-same-origin|unsafe-eval/)
    const script = await get('/boot.js')
    assert.equal(script.status, 200)
    const js = await script.text()
    assert.match(js, /BOOT_DURATION\s*=\s*3\.4/)
    assert.match(js, /by Makebelieve/)
    assert.match(js, /MessageChannel/)
    // The standalone SDK synthesizes its chime without console assets.
    assert.match(js, /ctx\.createOscillator\(\)/)
    assert.match(js, /"audio":\[\]/)
    assert.equal((await get('/audio/mdeck-boot.wav')).status, 404)
    assert.equal((await get('/cart/cover.svg')).status, 200)
    assert.match(await (await get('/cart/game.ts')).text(), /export function createGame/)
    assert.equal((await get('/cart/..%2Fdemo.mcart')).status, 404)
    const events = await fetch(server.url + '/events', { signal: AbortSignal.timeout(8000) })
    assert.match(events.headers.get('content-type')!, /text\/event-stream/)
    const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader()
    assert.match((await reader.read()).value!, /connected/)
    await writeFile(join(stage, 'level.json'), '[1,2]')
    await packMcart(stage, target)
    assert.match((await reader.read()).value!, /data: reload/)
    assert.equal((await get('/cart/level.json')).status, 200)
    await reader.cancel()
    await server.close()
    await writeFile(target, 'not a zip')
    await assert.rejects(startCartridgeServer({ target, open: false }), /E-09[\s\S]*FIX:/)
    const fault = await startCartridgeServer({ target, open: false, allowFault: true })
    t.after(() => fault.close())
    assert.equal(fault.validation.errors[0].code, 'E-09')
    assert.equal((await fetch(fault.url + '/cart/game.ts')).status, 404)
  },
)

const require = createRequire(import.meta.url)
test(
  'Chromium: BIOS animates for 3.4 seconds before live frames on launch, reboot and hot reload',
  { timeout: 35000 },
  async (t) => {
    let chromium
    try {
      chromium = require(process.env.MDECK_PLAYWRIGHT_PATH || 'playwright').chromium
    } catch {
      return t.skip('Install the Playwright dev dependency for the browser test')
    }

    const stage = await mkdtemp(join(tmpdir(), 'md01-browser-')),
      target = join(stage, 'play.mcart')
    t.after(() => rm(stage, { recursive: true, force: true }))
    run('init', stage)
    await writeFile(join(stage, 'level.json'), '{"name":"live"}')
    await writeFile(
      join(stage, 'game.ts'),
      `
    export function createGame() {
      let pen: CanvasRenderingContext2D, host, name
      return {
        async mount(canvas, hud, h) {
          host = h; pen = canvas.getContext('2d')
          name = (await (await fetch(new Request('level.json'))).json()).name
          h.save.write('★'); h.save.write('★'.repeat(90000))
        },
        update(dt,input) { host.setTelemetry(name + (input.boost ? ' boost' : '')) },
        render(){ pen.fillStyle='#ff6418'; pen.fillRect(0,0,640,480) },
      }
    }
  `,
    )
    await packMcart(stage, target)
    const server = await startCartridgeServer({ target, open: false, watch: true })
    t.after(() => server.close())
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
    t.after(() => browser.close())
    const page = await browser.newPage(),
      errors: string[] = []
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e: Error) => errors.push(e.message))
    page.on('console', (m: { type(): string; text(): string }) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    const wait = (state: string) => page.locator('#status', { hasText: state }).waitFor()
    let started = Date.now()
    await page.goto(server.url)
    await wait('BOOT')
    const image = () => page.locator('#boot').evaluate((el: HTMLCanvasElement) => el.toDataURL())
    const first = await image()
    await page.waitForTimeout(1400)
    assert.notEqual(await image(), first)
    assert.equal(page.frames().length, 1)
    await wait('LIVE')
    assert.ok(Date.now() - started >= 3400)
    assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts')
    const frame = page.frames()[1]
    assert.equal(await frame.evaluate(() => self.origin), 'null')
    assert.deepEqual(
      await frame.evaluate(() => [
        ...document.querySelector('canvas')!.getContext('2d')!.getImageData(0, 0, 1, 1).data,
      ]),
      [255, 100, 24, 255],
    )
    assert.equal(await page.locator('#bytes').innerText(), '3')
    assert.equal(await page.evaluate(() => localStorage.getItem('mdeck:devkit:minimal-2d:v1')), '★')
    assert.equal(
      await frame.evaluate(async () => {
        try {
          await fetch('https://example.invalid/')
          return false
        } catch (error) {
          return String(error).includes('E-07')
        }
      }),
      true,
    )
    await page.keyboard.down('Space')
    await page.locator('#telemetry', { hasText: 'live boost' }).waitFor()
    await page.keyboard.up('Space')
    await page.keyboard.press('Escape')
    await wait('PAUSED')
    await page.locator('#pause').click()
    await wait('LIVE')
    started = Date.now()
    await page.locator('#reboot').click()
    await wait('BOOT')
    await wait('LIVE')
    assert.ok(Date.now() - started >= 3400)
    await writeFile(join(stage, 'level.json'), '{"name":"updated"}')
    started = Date.now()
    await packMcart(stage, target)
    await wait('BOOT')
    await wait('LIVE')
    assert.ok(Date.now() - started >= 3400)
    await page.locator('#telemetry', { hasText: 'updated' }).waitFor()
    await page.locator('#eject').click()
    await wait('EJECTED')
    assert.equal(page.frames().length, 1)
    assert.deepEqual(errors, [])
  },
)

test('CLI optimize shrinks oversized PNGs and high-poly GLB meshes + embedded textures locally', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'md01-opt-'))
  const rawDir = join(root, 'raw')
  const stageDir = join(root, 'stage')
  t.after(() => rm(root, { recursive: true, force: true }))
  run('init', stageDir, '--template', 'minimal-2d')
  const { Document, NodeIO } = await import('@gltf-transform/core')
  const sharp = (await import('sharp')).default
  const { mkdir } = await import('node:fs/promises')
  await mkdir(rawDir, { recursive: true })

  // 1408x768 loose image (Nano Banana size — trips E-04).
  await sharp({
    create: { width: 1408, height: 768, channels: 4, background: { r: 24, g: 120, b: 255, alpha: 1 } },
  }).png().toFile(join(rawDir, 'banner.png'))

  // Synthetic 64x64 grid GLB (8,192 tris) with a 1536x1536 embedded PNG texture.
  const doc = new Document()
  const buf = doc.createBuffer()
  const grid = 64
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let y = 0; y <= grid; y++) {
    for (let x = 0; x <= grid; x++) {
      const fx = x / grid - 0.5
      const fy = y / grid - 0.5
      positions.push(fx * 4, Math.sin(fx * 6) * Math.cos(fy * 6) * 0.25, fy * 4)
      uvs.push(x / grid, y / grid)
    }
  }
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const a = y * (grid + 1) + x
      const b = a + 1
      const c = a + grid + 1
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  const posAcc = doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buf)
  const uvAcc = doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf)
  const idxAcc = doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(indices)).setBuffer(buf)
  const bigTex = await sharp({
    create: { width: 1536, height: 1536, channels: 3, background: { r: 220, g: 90, b: 40 } },
  }).png().toBuffer()
  const tex = doc.createTexture('albedo').setMimeType('image/png').setImage(new Uint8Array(bigTex))
  const mat = doc.createMaterial('terrain').setBaseColorTexture(tex)
  const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setAttribute('TEXCOORD_0', uvAcc).setIndices(idxAcc).setMaterial(mat)
  const mesh = doc.createMesh('grid').addPrimitive(prim)
  const node = doc.createNode('grid').setMesh(mesh)
  doc.createScene('scene').addChild(node)
  const glbBytes = await new NodeIO().writeBinary(doc)
  await writeFile(join(rawDir, 'terrain.glb'), glbBytes)

  const dry = JSON.parse(run('optimize', rawDir, '--profile', 'prop', '--dry-run', '--json'))
  assert.equal(dry.dryRun, true)
  assert.equal(dry.summary.optimizedFiles, 2)
  assert.equal(dry.summary.trianglesBefore, 8192)
  assert.equal(dry.summary.maxTextureEdgeBefore, 1536)

  const outAssets = join(stageDir, 'assets')
  const applied = JSON.parse(run('optimize', rawDir, '--out', outAssets, '--profile', 'prop', '--json'))
  assert.equal(applied.summary.optimizedFiles, 2)
  assert.equal(applied.summary.failedFiles, 0)
  assert.ok(applied.summary.trianglesAfter <= 3700, `Expected <=3700 tris, got ${applied.summary.trianglesAfter}`)
  assert.ok(applied.summary.maxTextureEdgeAfter <= 256, `Expected <=256px, got ${applied.summary.maxTextureEdgeAfter}`)
  assert.ok(applied.summary.bytesSaved > 0)

  // Stage with optimized assets validates PASS cleanly; second run is idempotent.
  const validated = JSON.parse(run('validate', stageDir, '--json'))
  assert.equal(validated.status, 'PASS')
  const second = JSON.parse(run('optimize', outAssets, '--profile', 'prop', '--json'))
  assert.equal(second.summary.optimizedFiles, 0)
  assert.equal(second.summary.unchangedFiles, 2)
})
