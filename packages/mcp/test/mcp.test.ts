import test from 'node:test'
import manifest from '../package.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../bin/mdeck-mcp.mjs', import.meta.url))
test('MCP stdio negotiates protocol, serves docs and exercises local tools and publishing preflight on real files', { timeout: 20000 }, async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'md01-mcp-'))
  const isolatedHome = await mkdtemp(join(tmpdir(), 'md01-mcp-home-'))
  const proc = spawn(process.execPath, [bin], {
    stdio: 'pipe',
    env: { ...process.env, HOME: isolatedHome, MDECK_API_TOKEN: '' },
  })
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  t.after(async () => {
    proc.stdin.end()
    proc.kill()
    await rm(projectDir, { recursive: true, force: true })
    await rm(isolatedHome, { recursive: true, force: true })
  })
  let id = 0
  async function rpc(method: string, params: object = {}) {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    const line = await lines.next()
    assert.equal(line.done, false)
    const message = JSON.parse(line.value)
    assert.equal(message.jsonrpc, '2.0'); assert.equal(message.id, id); assert.ok(!message.error, JSON.stringify(message.error))
    return message.result
  }
  async function call(name: string, args: object = {}, raw = false) {
    const result = await rpc('tools/call', { name, arguments: args })
    assert.ok(!result.isError, result.content[0].text)
    return raw ? result.content[0].text : JSON.parse(result.content[0].text)
  }
  const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.equal(init.protocolVersion, '2025-03-26'); assert.equal(init.serverInfo.version, manifest.version)
  proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const tools = (await rpc('tools/list')).tools
  assert.equal(tools.length, 19); assert.ok(tools.every((t: { inputSchema: { type: string } }) => t.inputSchema.type === 'object'))
  const docs = await call('list_docs')
  assert.ok(docs.length >= 16); assert.ok(docs[0].title)
  assert.ok(docs.some((d: { docId: string; slug: string }) => d.docId === 'MD01-DOC-09' && d.slug === 'multiplayer'))
  const manual = await call('read_doc', { slug: 'multiplayer' }, true)
  assert.equal(manual, await call('read_doc', { docId: 'MD01-DOC-09' }, true))
  assert.match(manual, /MD-Link Multiplayer/)
  const contract = await call('read_contract', { name: 'net' }, true)
  assert.match(contract, /interface MDeckNetPort/)
  assert.match(contract, /function interpolatePose/)
  const uri = 'mdeck://contracts/net'
  assert.equal((await rpc('resources/read', { uri })).contents[0].text, contract)
  const llms = await call('read_doc', { slug: 'llms' }, true)
  assert.ok(llms.length < 3500, `Expected compact LLMS cheat-sheet, got ${llms.length} chars`)
  assert.match(llms, /optimize_assets/)
  assert.match(llms, /mdeck_login_url/)
  assert.match(await call('read_doc', { docId: 'MD01-DOC-01' }, true), /MD01-DOC-01/)
  assert.match(await call('read_doc', { docId: 'MD01-DOC-14' }, true), /optimize_assets/)
  assert.match(await call('read_doc', { docId: 'MD01-DOC-15' }, true), /PMREMGenerator/)
  const auth = await call('mdeck_auth_status')
  assert.equal(auth.authenticated, false)
  assert.match(auth.instructions, /mdeck_login_url/)
  assert.match(auth.instructions, /mdeck login/)
  assert.match(await call('read_contract', { name: 'limits' }, true), /MD01_LIMITS/)
  const resources = await rpc('resources/list')
  assert.ok(resources.resources.length >= docs.length)
  assert.ok(resources.resources.some((r: { uri: string }) => r.uri === uri))
  const content = await rpc('resources/read', { uri: 'mdeck://docs/hardware' })
  assert.match(content.contents[0].text, /MD01-DOC-01/)
  const ok = await call('check_budget', { textures: [{ width: 512, height: 512 }] })
  assert.ok(ok.passed); assert.equal(ok.metrics.textureVramBytes, 1398102)
  const bad = await call('check_budget', { compressedBytes: 33554433, assetCount: 257, saveBytes: 262145,
    residentBytes: 134217729, largestAssetBytes: 16777217, textures: [{ width: 2048, height: 1 }] })
  assert.deepEqual(bad.errors.map((e: { code: string }) => e.code), ['E-01', 'E-02', 'E-03', 'E-04', 'E-05', 'E-06'])
  const scaffold = { targetDir: projectDir, template: 'minimal-2d', title: 'Orbit ★', id: 'my-game' }
  assert.equal((await call('scaffold_game', scaffold)).id, 'my-game')
  assert.ok((await rpc('tools/call', { name: 'scaffold_game', arguments: scaffold })).isError)
  assert.equal((await call('validate_project', { projectDir })).status, 'PASS')
  const runner = await call('mdeck_run_cartridge', { path: projectDir, open: false })
  assert.match(runner.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(runner.bootSequenceForced && runner.watching && runner.validation.passed)
  assert.equal(runner.cartridge.id, 'my-game')
  assert.deepEqual(runner.multiplayer, { available: false })
  assert.match(runner.cartridge.sha256, /^[a-f0-9]{64}$/)
  assert.match(runner.message, /Forced 3\.4s MD-01 boot/)
  assert.match(await (await fetch(runner.url)).text(), /MD-PAD 01/)
  assert.deepEqual(await call('mdeck_stop_cartridge', { url: runner.url }), { stopped: [runner.url] })
  await assert.rejects(fetch(runner.url))
  const targetDir = join(isolatedHome, 'link')
  assert.ok((await rpc('tools/call', { name: 'scaffold_game', arguments: { targetDir, template: 'link-coop', id: 'local-0123456789abcdef' } })).isError)
  assert.equal((await call('scaffold_game', { template: 'link-coop', targetDir, id: 'team' })).id, 'team')
  await symlink(fileURLToPath(new URL('../../../node_modules', import.meta.url)), join(targetDir, 'node_modules'), 'dir')
  execFileSync(process.execPath, ['build.mjs'], { cwd: targetDir, stdio: 'pipe' })
  const args = { path: join(targetDir, 'stage'), open: false, watch: false }
  const remote = await rpc('tools/call', { name: 'mdeck_run_cartridge', arguments: { ...args, net: 'remote' } })
  assert.ok(remote.isError)
  const link = await call('mdeck_run_cartridge', args)
  assert.deepEqual(link.multiplayer, { available: true, mode: 'coop', maxPlayers: 4, transport: 'loopback' })
  await call('mdeck_stop_cartridge', { url: link.url })
  const preflight = await call('preflight_publish', { projectDir })
  assert.ok(preflight.readyForSubmission)
  assert.equal(preflight.publisher, 'https://mdeck.games')
  const publish = await call('mdeck_publish_game', { projectDir, dryRun: true, version: '2.0.0' })
  assert.equal(publish.version, '2.0.0'); assert.equal(publish.game.id, 'my-game'); assert.ok(publish.trc.passed)
  const m = await call('generate_manifest', { projectDir, write: true })
  assert.equal(m.title, 'Orbit ★'); assert.equal(m.gameId, 'my-game')
  const untilEOF = await call('mdeck_run_cartridge', { path: projectDir, open: false, watch: false })
  assert.equal(untilEOF.watching, false)
  await writeFile(join(projectDir, 'bad.png'), Buffer.from('89504e470d0a1a0a0000000d4948445200000800000008000806000000', 'hex'))
  const rejected = await call('validate_project', { projectDir })
  assert.equal(rejected.status, 'REJECTED'); assert.match(JSON.stringify(rejected.errors), /E-04/)
  const audit = await call('inspect_assets', { projectDir })
  assert.equal(audit.maxTextureWidth, 2048); assert.match(audit.files[0].sha256, /^[a-f0-9]{64}$/)
  const failed = await rpc('tools/call', { name: 'mdeck_run_cartridge', arguments: { path: projectDir, open: false } })
  assert.ok(failed.isError); assert.match(failed.content[0].text, /E-04[\s\S]*FIX:/)
  await rm(join(projectDir, 'bad.png'))
  // Real 1408x768 PNG + GLB with oversized texture trip E-04, then optimize_assets repairs both over stdio cleanly.
  const sharp = (await import('sharp')).default
  const { Document, NodeIO } = await import('@gltf-transform/core')
  await sharp({
    create: { width: 1408, height: 768, channels: 4, background: { r: 255, g: 100, b: 24, alpha: 1 } },
  }).png().toFile(join(projectDir, 'big-cover.png'))
  const gdoc = new Document()
  const gbuf = gdoc.createBuffer()
  const gpos = gdoc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(gbuf)
  const gtexImg = await sharp({ create: { width: 1536, height: 1536, channels: 3, background: { r: 80, g: 180, b: 240 } } }).png().toBuffer()
  const gtex = gdoc.createTexture('albedo').setMimeType('image/png').setImage(new Uint8Array(gtexImg))
  const gmat = gdoc.createMaterial('m').setBaseColorTexture(gtex)
  gdoc.createScene('s').addChild(gdoc.createNode('n').setMesh(gdoc.createMesh('m').addPrimitive(gdoc.createPrimitive().setAttribute('POSITION', gpos).setMaterial(gmat))))
  await writeFile(join(projectDir, 'prop.glb'), await new NodeIO().writeBinary(gdoc))
  assert.equal((await call('validate_project', { projectDir })).status, 'REJECTED')
  const dry = await call('optimize_assets', { projectDir, maxTexturePx: 512, dryRun: true })
  assert.equal(dry.summary.optimizedFiles, 2)
  assert.equal(dry.files[0].status, 'would-optimize')
  const opt = await call('optimize_assets', { projectDir, maxTexturePx: 512 })
  assert.equal(opt.summary.optimizedFiles, 2)
  assert.equal(opt.summary.maxTextureEdgeAfter, 512)
  assert.equal(opt.manifestStale, true)
  await call('generate_manifest', { projectDir, write: true })
  assert.equal((await call('validate_project', { projectDir })).status, 'PASS')
  const exited = once(proc, 'exit')
  proc.stdin.end()
  assert.equal((await exited)[0], 0)
  await assert.rejects(fetch(untilEOF.url))
})

test('MCP Content-Length counts UTF-8 bytes and supports 2024-11-05', () => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: '★', method: 'initialize', params: { protocolVersion: '2024-11-05' } })
  const input = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
  const [header, json] = execFileSync(process.execPath, [bin], { input, encoding: 'utf8' }).split('\r\n\r\n')
  assert.equal(header, `Content-Length: ${Buffer.byteLength(json)}`)
  assert.equal(JSON.parse(json).result.protocolVersion, '2024-11-05'); assert.equal(JSON.parse(json).id, '★')
})
