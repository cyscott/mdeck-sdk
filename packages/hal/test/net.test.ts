import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { createOfflineNetPort, interpolatePose } from '../src/index.ts'
import { createNetBroker, type LinkTransport } from '../src/netBroker.ts'
import { roomCode, randomCode, decodeCommand, validValue } from '../src/netCodec.ts'

function fixture() {
  const sent: any[] = [], sockets: LinkTransport[] = []
  const broker = createNetBroker({ gameId: 'md-demo', maxPlayers: 3, createSocket() {
    const socket: LinkTransport = { bufferedAmount: 0, onmessage: null, onclose: null, onerror: null,
      send: data => sent.push(JSON.parse(data)), close() {} }
    sockets.push(socket)
    return socket
  } })
  const packet = (p: unknown) => sockets.at(-1)!.onmessage!(new MessageEvent('message', { data: JSON.stringify(p) }))
  const self = { id: 'p_a', name: 'Player 1', meta: { ignore: true }, state: null, joinedAt: 100 }
  const other = { ...self, id: 'p_b', name: 'Player 2' }
  const welcome = { t: 'welcome', protocol: 'scenedepot-rooms/1', gameId: 'md-demo', roomCode: 'TEST', self,
    peers: [self, other], hostId: 'p_b', isHost: false, roomState: {}, iceServers: [{ urls: ['ignored'] }],
    limits: { plan: 'free', maxPlayersPerRoom: 8, maxHz: 60, maxMessageBytes: 64000, persistentState: false }, ts: 101 }
  return { broker, sent, sockets, packet, welcome, net: broker.port }
}

test('offline facade and pose helper are portable, finite and non-mutating', () => {
  const p = createOfflineNetPort()
  assert.equal(p.status, 'unavailable'); assert.equal(p.sendState({}), false)
  assert.equal(p.sendEvent('a'), false); assert.equal(p.setRoomState('b', 5), false)
  p.on('welcome', () => assert.fail())()
  const a = { x: 1, y: 0, z: 1, ry: Math.PI - 0.1, hp: 4 }
  const b = { x: 5, y: 4, z: 3, ry: -Math.PI + 0.1, hp: 3 }
  const pose = interpolatePose(a, b, 0.5)
  assert.equal(pose.x, 3); assert.equal(pose.ry, Math.PI); assert.equal(pose.hp, 3)
  assert.equal(interpolatePose(a, b).x, 2); assert.equal(a.x, 1)
  assert.equal(interpolatePose(null, { ...b, x: NaN }, Infinity).x, 0)
  assert.equal(interpolatePose(a, b, 10).x, b.x)
})

test('room code normalization is strict; generated codes use the unambiguous alphabet', () => {
  assert.equal(roomCode(' ab2c34de '), 'AB2C34DE')
  for (const bad of ['abc', 'ab-cd', 'é123', 'ABCD12345', 'ABC D', null]) assert.equal(roomCode(bad), null)
  for (let i = 0; i < 50; ++i) assert.match(randomCode(), /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/)
})

test('bounded JSON rejects structural hazards and measures the complete UTF-8 command', () => {
  const cycle: any = {}; cycle.ref = cycle
  let nested: any = null
  for (let i = 0; i < 14; i++) nested = [nested]
  for (const bad of [NaN, Infinity, undefined, () => {}, 5n, Symbol(), new Date(), new Uint8Array(1), new Map(),
    cycle, new Array(257).fill(1), new Array(5), nested, { get x() { throw Error() } },
    { nested: { constructor: 1 } }, JSON.parse('{"__proto__":0}'), { prototype: 'a' }]) assert.equal(validValue(bad), false)
  const text = (x: string) => JSON.stringify({ op: 'state', data: { x } })
  const fill = 'é'.repeat(4000) + 'a'.repeat(192 - text('').length)
  assert.equal(Buffer.byteLength(text(fill)), 8192)
  assert.ok(decodeCommand(text(fill))); assert.equal(decodeCommand(text(fill + 'a')), null)
  for (const bad of ['{}', '{', '{"op":"state","data":null}', '{"op":"state","data":{},"url":"x"}']) assert.equal(decodeCommand(bad), null)
})

test('welcome, late replay, sanitization, KV deletion, atomic host migration and listener isolation', async t => {
  const { broker, packet, net, sockets, welcome } = fixture()
  t.after(() => broker.dispose())
  assert.equal(sockets.length, 0); assert.equal(net.status, 'offline'); assert.equal(net.available, true)
  assert.equal(broker.joinRoom(' test '), true); assert.equal(net.connected, false)
  assert.equal(net.sendState({ x: 1 }), false)
  let replay = 0, cancelled = false
  net.on('welcome', () => { throw Error('untrusted subscriber') })
  net.on('welcome', () => { net.on('welcome', () => { ++replay }) })
  packet(welcome)
  net.on('welcome', () => { cancelled = true })()
  await Promise.resolve()
  assert.equal(cancelled, false); assert.equal(replay, 1)
  assert.deepEqual(net.limits, { maxHz: 15, maxMessageBytes: 8192, maxPlayers: 3, maxRoomKeys: 32 })
  assert.equal(net.self?.id, 'p_a'); assert.equal(net.peers.length, 1); assert.ok(!('meta' in net.self!))
  assert.ok(!('iceServers' in net)); assert.ok(Object.isFrozen(net.peers[0]))
  assert.equal(net.setRoomState('a', 1, { hostOnly: true }), false)
  packet({ t: 'state', from: 'p_b', d: { x: 2 }, ts: 102 })
  assert.equal(net.peers[0].state?.x, 2)
  packet({ t: 'room_state', from: 'p_b', k: 'flag', v: 2 })
  assert.equal(net.roomState.flag, 2)
  packet({ t: 'room_state', from: 'p_b', k: 'flag', v: null })
  assert.ok(!Object.hasOwn(net.roomState, 'flag'))
  const order: unknown[] = []
  net.on('peerLeave', id => order.push(id, net.peers.length, net.isHost))
  net.on('hostChange', id => order.push(id))
  packet({ t: 'peer_leave', peerId: 'p_b', hostId: 'p_a' })
  assert.deepEqual(order, ['p_b', 0, true, 'p_a'])
  assert.equal(net.setRoomState('a', 2, { hostOnly: true }), true)
  broker.leaveRoom(); assert.equal(net.connected, false); assert.equal(net.self, null)
})

test('trusted broker enforces rate, congestion, session and epoch even on forged guest commands', async t => {
  const { broker, net, sent, sockets, packet, welcome } = fixture()
  t.after(() => broker.dispose())
  const session = crypto.randomUUID(), delivered: any[] = []
  broker.attach(session, m => delivered.push(m))
  broker.joinRoom('TEST'); packet(welcome)
  const epoch = delivered.at(-1).epoch
  const tx = { session, type: 'net:tx', epoch, value: JSON.stringify({ op: 'state', data: { x: 0 } }) }
  assert.equal(broker.accept({ ...tx, session: 'wrong' }), false)
  assert.equal(broker.accept({ ...tx, value: '{}', extra: 1 }), false)
  assert.equal(broker.accept(tx), true)
  for (let i = 1; i <= 100; i++) net.sendState({ x: i })
  await wait(105)
  assert.deepEqual(sent.map(m => m.d.x), [0, 100])
  assert.equal(net.sendEvent('!', 1), false)
  assert.equal(net.sendEvent('go', 1, { to: 'ghost' }), false)
  for (let i = 0; i < 22; i++) net.sendEvent('go', i)
  assert.ok(sent.filter(m => m.t === 'event').length <= 20)
  sockets[0].bufferedAmount = 65536
  assert.equal(net.setRoomState('flag', 1), false)
  const old = sockets[0].onmessage!
  broker.leaveRoom(); broker.joinRoom('TEST'); packet(welcome)
  old(new MessageEvent('message', { data: '{}' }))
  assert.equal(broker.accept(tx), false)
  assert.ok(net.connected)
  sockets[1].onerror!(new Event('error')); assert.equal(net.status, 'reconnecting')
  broker.dispose(); assert.equal(net.status, 'unavailable'); assert.equal(net.sendState({}), false)
})

test('wrong identity, hostile room data and over-capacity welcomes never become connected', () => {
  for (const patch of [{ gameId: 'other' }, { roomState: { bad: { prototype: 1 } } }, { peers: Array(4).fill({}) }]) {
    const { broker, packet, welcome, net } = fixture()
    broker.joinRoom('TEST'); packet({ ...welcome, ...patch })
    assert.equal(net.status, 'offline'); broker.dispose()
  }
})

test('background bridge coalesces to one current snapshot; stale sockets cannot deliver after reconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { broker, net, packet, welcome, sockets } = fixture()
  t.after(() => broker.dispose())
  const deliveries: any[] = []
  broker.attach(crypto.randomUUID(), msg => deliveries.push(msg))
  broker.joinRoom('TEST'); packet(welcome)
  const first = sockets[0].onmessage!, n = deliveries.length
  broker.suspend(true)
  for (let x = 0; x < 20; x++) packet({ t: 'state', from: 'p_b', d: { x }, ts: x })
  packet({ t: 'room_state', from: 'p_a', k: 'turn', v: 2, ts: 50 })
  assert.equal(deliveries.length, n)
  broker.suspend(false)
  assert.equal(deliveries.length, n + 1)
  assert.equal(deliveries[n].value.snapshot.peers[0].state.x, 19)
  assert.equal(deliveries[n].value.snapshot.roomState.turn, 2)
  sockets[0].onerror!(new Event('error'))
  t.mock.timers.tick(1000)
  assert.equal(sockets.length, 2)
  first(new MessageEvent('message', { data: JSON.stringify(welcome) }))
  assert.equal(net.connected, false)
  const self = { ...welcome.self, id: 'p_c' }
  packet({ ...welcome, self, peers: [self], hostId: self.id })
  assert.equal(net.self?.id, 'p_c'); assert.equal(net.peers.length, 0); assert.deepEqual(net.roomState, {})
  broker.leaveRoom()
  t.mock.timers.tick(60000); assert.equal(sockets.length, 2)
})

test('welcome timeout has three bounded retries; non-host and key limits cannot be bypassed', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { broker, net, packet, welcome, sockets } = fixture()
  t.after(() => broker.dispose())
  broker.joinRoom('TEST')
  for (const delay of [1000, 2000, 4000]) {
    t.mock.timers.tick(10000); assert.equal(net.status, 'reconnecting')
    t.mock.timers.tick(delay)
  }
  t.mock.timers.tick(10000); assert.equal(net.status, 'offline'); assert.equal(sockets.length, 4)
  broker.joinRoom('TEST')
  packet({ ...welcome, roomState: Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['k' + i, i])) })
  assert.equal(net.setRoomState('overflow', true), false)
  assert.equal(net.setRoomState('k0', false), true)
  assert.equal(net.setRoomState('k0', false, { hostOnly: true }), false)
  assert.equal(net.setRoomState('k0', null), true)
})
