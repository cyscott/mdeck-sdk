// Smoke test the local release archive, or pass a public release URL as argv[2].
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import manifest from '../packages/mcp/package.json' with { type: 'json' }

const cwd = await mkdtemp(join(tmpdir(), 'md01-client-'))
const spec = process.argv[2] || pathToFileURL(resolve(`out/mdeck-mcp-${manifest.version}.tgz`)).href
const env = { ...process.env, MDECK_API_TOKEN: '', npm_config_audit: 'false', npm_config_fund: 'false' }
const child = spawn('npx', ['-y', spec], { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] })
const exited = once(child, 'exit')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
let id = 0
async function rpc(method, params = {}) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
  const line = await lines.next()
  assert.ok(!line.done, 'MCP server exited early')
  const response = JSON.parse(line.value)
  assert.equal(response.id, id)
  assert.ok(!response.error, JSON.stringify(response.error))
  return response.result
}
async function call(name, args, text = false) {
  const response = await rpc('tools/call', { name, arguments: args })
  const body = response.content[0].text
  assert.ok(!response.isError, body)
  return text ? body : JSON.parse(body)
}
try {
  const info = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } })
  if (!process.argv[2]) assert.equal(info.serverInfo.version, manifest.version)
  console.log(info.serverInfo)
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  assert.equal((await rpc('tools/list')).tools.length, 19)
  const docs = await call('list_docs', {})
  assert.ok(docs.length >= 16)
  assert.ok(!docs.some(doc => doc.slug === 'makebelieve'))
  for (const doc of docs) {
    const text = await call('read_doc', { docId: doc.docId }, true)
    assert.ok(text.length)
    assert.doesNotMatch(text, /api\.scenedepot\.com|\/docs\/makebelieve|MD01-DOC-13/i)
  }
  for (const slug of ['multiplayer', 'packaging']) {
    const text = await call('read_doc', { slug }, true)
    assert.ok(text.includes('--net wss://rooms.makebelieve.land'), slug)
  }
  for (const { uri } of (await rpc('resources/list')).resources.filter(r => r.uri.includes('/contracts/')))
    assert.ok((await rpc('resources/read', { uri })).contents[0].text.length)
  console.log('19 tools, manuals and contracts OK')
  for (const template of ['minimal-2d', 'link-coop', 'stage-3d', 'horizon-flight', 'velocity-racer']) {
    const targetDir = join(cwd, template)
    await call('scaffold_game', { template, targetDir })
    const npm = args => execFileSync('npm', args, { cwd: targetDir, env, stdio: ['ignore', 'pipe', 'inherit'] })
    npm(['install', '--no-audit', '--no-fund'])
    npm(['run', 'build'])
    const path = join(targetDir, 'game.mcart')
    const validation = await call('validate_project', { projectDir: path })
    assert.ok(validation.passed, JSON.stringify(validation.errors))
    const { url } = await call('mdeck_run_cartridge', { path, open: false, watch: false })
    assert.ok((await fetch(url)).ok)
    await call('mdeck_stop_cartridge', { url })
    console.log(template, 'build, validation and devkit OK')
    if (template === 'minimal-2d') {
      const report = await call('mdeck_run_quality_check', { mcart: path })
      assert.ok(report.passed, JSON.stringify(report.errors))
      console.log('Chromium QA passed at', report.fps, 'FPS')
      assert.ok((await call('mdeck_publish_game', { mcart: path, dryRun: true })).dryRun)
    }
  }
} finally {
  child.stdin.end()
  const [code] = await exited
  await rm(cwd, { recursive: true, force: true })
  assert.equal(code, 0)
}
