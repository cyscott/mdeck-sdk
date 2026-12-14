import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'

const { installRelay, relayOrigin } = await import(new URL('../roomsRelay.mjs', import.meta.url).href)
// Use Playwright's local test client for explicit Origin and fragmented sends.
const require = createRequire(import.meta.url)
const { ws: Client } = require(require.resolve('playwright-core/package.json').replace('package.json','lib/utilsBundle.js'))

async function relay() {
  const server = createServer()
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`
  const cart = { id: 'demo', multiplayer: { mode: 'coop', maxPlayers: 2 } }
  const reset = installRelay(server, () => ({ origin, cart }))
  function open(code = 'TEST', source = origin, slug = 'md-demo') {
    const socket = new Client(`ws://127.0.0.1:${port}/rooms/${slug}/${code}`, { origin: source })
    const messages: any[] = [], listeners: Array<(m: any) => void> = []
    socket.on('message', (data: Buffer) => {
      const m = JSON.parse(data.toString()), listener = listeners.shift()
      if (listener) listener(m); else messages.push(m)
    })
    return { socket, send: (p: unknown) => socket.send(JSON.stringify(p)),
      next: () => messages.length ? Promise.resolve(messages.shift()) : new Promise<any>(resolve => listeners.push(resolve)) }
  }
  return { port, origin, open, reset, close: () => { reset(); return new Promise<void>(done => server.close(() => done())) } }
}

test('remote endpoint must be an explicit secure origin or loopback', () => {
  assert.equal(relayOrigin(undefined), null)
  assert.equal(relayOrigin('ws://127.0.0.1:8300'), 'ws://127.0.0.1:8300')
  assert.equal(relayOrigin('wss://relay.invalid/'), 'wss://relay.invalid')
  for (const url of ['ws://relay.invalid', 'https://relay.invalid', 'wss://user@relay.invalid', 'wss://relay.invalid/path',
    'wss://relay.invalid/?token=x', 'wss://relay.invalid#bad', "ws://localhost; script-src *"]) assert.throws(() => relayOrigin(url))
})

test('local Rooms v1: self-inclusive roster, fragmentation, state replay, targeted echo, KV, pong, capacity, migration and reset', { timeout: 8000 }, async t => {
  const server = await relay()
  t.after(server.close)
  const a = server.open(), first = await a.next()
  assert.equal(first.protocol, 'scenedepot-rooms/1'); assert.equal(first.isHost, true); assert.deepEqual(first.peers, [first.self])
  a.socket.send('{"t":"state",', { fin: false }); a.socket.send('"d":{"x":2}}', { fin: true })
  a.send({ t: 'room_set', k: 'round', v: 1, hostOnly: true })
  assert.equal((await a.next()).v, 1)
  const b = server.open(), second = await b.next()
  assert.equal((await a.next()).peer.id, second.self.id)
  assert.equal(second.peers[0].state.x, 2); assert.equal(second.roomState.round, 1)
  const c = server.open(); assert.equal((await c.next()).code, 'room_full')
  b.send({ t: 'event', to: first.self.id, name: 'fire', d: [1], echo: true })
  const event = await a.next(); assert.equal(event.from, second.self.id); assert.deepEqual(await b.next(), event)
  b.send({ t: 'room_set', k: 'round', v: 2, hostOnly: true }); assert.equal((await b.next()).code, 'not_host')
  a.send({ t: 'room_set', k: 'round', v: null }); assert.equal((await b.next()).v, null); await a.next()
  b.send({ t: 'ping', n: 123 }); assert.equal((await b.next()).n, 123)
  a.socket.close(); const leave = await b.next()
  assert.equal(leave.t, 'peer_leave'); assert.equal(leave.hostId, second.self.id)
  b.send({ t: 'room_set', k: 'round', v: 3, hostOnly: true }); assert.equal((await b.next()).v, 3)
  server.reset(); await once(b.socket, 'close')
  const fresh = await server.open().next(); assert.deepEqual(fresh.roomState, {}); assert.ok(fresh.isHost)
})

test('relay rejects cross-site, wrong namespace, malformed codes, binary, oversized and unmasked frames', { timeout: 8000 }, async t => {
  const server = await relay()
  t.after(server.close)
  await Promise.all([['TEST','https://elsewhere.invalid'], ['TEST',server.origin,'md-other'], ['A-B']].map(async args => {
    const socket = server.open(...args).socket
    const [err] = await once(socket, 'error'); assert.match(err.message, /403/)
  }))
  for (const [data, expected] of [[Buffer.from('x'), 1003], ['x'.repeat(8193), 1009]] as const) {
    const a = server.open(); await a.next(); a.socket.send(data)
    const [code] = await once(a.socket, 'close'); assert.equal(code, expected)
  }
  const raw = connect(server.port, '127.0.0.1'); await once(raw, 'connect')
  raw.write(`GET /rooms/md-demo/TEST HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nOrigin: ${server.origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`)
  await once(raw, 'data'); raw.write(Buffer.from([0x81, 0]))
  const chunks: Buffer[] = []
  for await (const part of raw) chunks.push(part)
  assert.equal(Buffer.concat(chunks).readUInt16BE(Buffer.concat(chunks).length - 2), 1002)
})
