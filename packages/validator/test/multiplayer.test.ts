import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validMultiplayer, scanSandbox, validateCartridgeFiles } from '../src/index.ts'
import { generateManifest, packMcart, writeManifest } from '../src/node.ts'

const multiplayer = { mode: 'coop', maxPlayers: 4 }
const cart = { format: 2, gameId: 'test-game', title: 'Link', entry: 'game.js', artwork: 'cover.svg' }

test('opt-in requires a canonical, non-reserved identity and exact schema', async () => {
  for (const id of ['local-0123456789abcdef', 'a'.repeat(46), 'Two', '-a', 'a--b', 'local:demo', '']) assert.equal(validMultiplayer(id, multiplayer), false)
  for (const value of [null, true, [], { mode: 'coop' }, { ...multiplayer, mode: 'open' }, { ...multiplayer, maxPlayers: 1 },
    { ...multiplayer, maxPlayers: 9 }, { ...multiplayer, maxPlayers: 2.5 }, { ...multiplayer, url: 'relay' }]) {
    assert.equal(validMultiplayer('game', value), false)
    const report = await validateCartridgeFiles([{ path: 'cartridge.json', data: Buffer.from(JSON.stringify({ ...cart, multiplayer: value })) }])
    assert.ok(report.errors.some(e => e.code === 'E-09' && e.message.includes('multiplayer')))
  }
  for (const mode of ['coop','versus','party','mixed']) assert.ok(validMultiplayer('x'.repeat(45), { maxPlayers: 8, mode }))
})

test('format 2 to 1 pack preserves capability, detects conflicts and drops stale opt-in on explicit regeneration', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mdeck-pack-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const descriptor = (x: unknown) => writeFile(join(dir, 'cartridge.json'), JSON.stringify(x))
  await descriptor({ ...cart, multiplayer })
  await writeFile(join(dir, 'cover.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  await writeFile(join(dir, 'game.js'), 'export function createGame(){return {mount(c,d,host){host.net.sendState({})},update(){},render(){}}}')
  const target = join(dir, 'test.mcart')
  const first = await packMcart(dir, target)
  assert.equal(first.manifest.format, 1); assert.deepEqual(first.manifest.multiplayer, multiplayer)
  assert.equal((await packMcart(dir, target)).sha256, first.sha256)
  await writeManifest(dir, { ...first.manifest, multiplayer: { maxPlayers: 2, mode: 'coop' } })
  await assert.rejects(packMcart(dir, target), /E-09/)
  await descriptor(cart)
  const solo = await generateManifest(dir)
  assert.ok(!('multiplayer' in solo))
  await writeManifest(dir, solo)
  assert.ok(!('multiplayer' in (await packMcart(dir, target)).manifest))
})

test('no direct transport exception for multiplayer', () => {
  for (const name of ['WebSocket','RTCPeerConnection','mozRTCPeerConnection','webkitRTCPeerConnection','EventSource'])
    assert.ok(scanSandbox('game.js', `new ${name}()` ).some(e => e.code === 'E-07'))
  assert.deepEqual(scanSandbox('game.js', 'host.net.sendState({x:1})'), [])
})
