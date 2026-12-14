import { mkdtemp, mkdir, rm, readFile, writeFile, stat } from 'node:fs/promises'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { packMcart } from '../packages/validator/src/node.ts'
import { readZip, validateArchive } from '../packages/validator/src/index.ts'
import { startCartridgeServer } from '../packages/cli/run.mjs'

const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const encode = text => new TextEncoder().encode(text)
const require = createRequire(new URL('../packages/cli/package.json', import.meta.url))

export async function readCartridge(path, version) {
  const info = await stat(path)
  if (info.isFile()) {
    if (info.size > 33554432) throw Error('E-01: Archive exceeds 32 MiB')
    return new Uint8Array(await readFile(path))
  }
  const temp = await mkdtemp(join(tmpdir(), 'mdeck-pack-'))
  try {
    const { outPath, manifest } = await packMcart(path, join(temp, 'release.mcart'))
    const bytes = new Uint8Array(await readFile(outPath))
    if (!manifest.entry.endsWith('.ts') && !version) return bytes
    // Build only from the validated snapshot. Never execute a project's build
    // config, install dependencies or follow paths from its metadata on disk.
    const files = await readZip(bytes),
      stage = join(temp, 'stage')
    if (!files.some((f) => f.path === 'cartridge.json')) return bytes
    const entry = manifest.entry.replace(/\.ts$/, '.js')
    for (const file of files) {
      if (file.path === 'manifest.json' || file.path.startsWith('dist/') || file.path.startsWith('qa-output/'))
        continue
      let data = file.data,
        name = file.path
      if (name === 'cartridge.json') {
        const cart = JSON.parse(decode(data))
        if (version) {
          cart.version = version
          cart.releaseId = manifest.gameId + '-' + version
        }
        cart.entry = entry
        cart.assets = []
        data = encode(JSON.stringify(cart))
      } else if (name === manifest.entry && name !== entry) {
        name = entry
        data = encode(stripTypeScriptTypes(decode(data)))
      }
      const target = join(stage, name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, data, { flag: 'wx' })
    }
    await packMcart(stage, outPath)
    return new Uint8Array(await readFile(outPath))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

// Exercise the public devkit offline. Only Creator Studio can grant a release seal.
export async function runQuality({ path, out }) {
  const bytes = await readCartridge(path)
  const trc = await validateArchive(bytes)
  const result = { scope: 'local', passed: false, verdict: 'reject', trc, capturedScreenshots: [], errors: [] }
  if (out) await mkdir(out, { recursive: true })
  if (trc.passed) {
    const temp = await mkdtemp(join(tmpdir(), 'mdeck-check-'))
    let browser, runner
    try {
      const target = join(temp, 'test.mcart')
      await writeFile(target, bytes)
      runner = await startCartridgeServer({ target, open: false })
      const { chromium } = require('playwright')
      browser = await chromium.launch({ chromiumSandbox: true, executablePath: process.env.CHROMIUM_PATH })
      const context = await browser.newContext({ serviceWorkers: 'block' })
      const origin = new URL(runner.url).origin
      await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort())
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      page.on('pageerror', error => result.errors.push(error.message))
      const capture = async name => {
        if (!out) return
        await page.locator('#glass').screenshot({ path: join(out, name) })
        result.capturedScreenshots.push(name)
      }
      const status = async expected => {
        await page.waitForFunction(s => [s, 'FAULT'].includes(document.querySelector('#status').textContent), expected)
        if (await page.locator('#status').innerText() === 'FAULT') throw Error('Devkit reported a cartridge fault')
      }
      await page.goto(runner.url)
      await capture('boot.png')
      await status('LIVE')
      for (const [i, key] of ['ArrowRight', 'Space', 'ArrowUp'].entries()) {
        await page.keyboard.down(key)
        await page.waitForTimeout(500)
        await page.keyboard.up(key)
        await capture('play-' + (i + 1) + '.png')
      }
      result.fps = parseInt(await page.locator('#fps').innerText(), 10)
      if (!(result.fps >= 30)) result.errors.push('FPS sample below 30 or unavailable')
      await page.click('#pause')
      await status('PAUSED')
      await page.click('#pause')
      await status('LIVE')
      await page.click('#eject')
      result.passed = result.errors.length === 0
      result.verdict = result.passed ? 'pass' : 'reject'
    } catch (error) {
      result.errors.push(error.message)
      result.verdict = 'incomplete'
    } finally {
      await browser?.close()
      await runner?.close()
      await rm(temp, { recursive: true, force: true })
    }
  }
  if (out) await writeFile(join(out, 'qa-report.json'), JSON.stringify(result, null, 2) + '\n')
  return result
}
