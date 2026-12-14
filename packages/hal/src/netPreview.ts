import { MD01_NET_LIMITS as L, type MDeckNetValue, type MDeckNetObject } from './net.ts'
import { fits, validCommand } from './netCodec.ts'
import { createNetBroker, type LinkTransport } from './netBroker.ts'

// Common in-memory Rooms v1 reducer for the trusted preview and CLI relay.
export function localRoom(gameId: string, roomCode: string, maximum: number) {
  type Peer = { id: string; name: string; state: MDeckNetObject | null; meta: {}; joinedAt: number }
  type Output = (packet: Record<string, unknown>) => void
  const members = new Map<string, { peer: Peer; send: Output; next: number; since: number; events: number; writes: number }>()
  const roomState = new Map<string, MDeckNetValue>()
  const host = () => members.keys().next().value
  function broadcast(packet: Record<string, unknown>, except?: string) {
    for (const [id, member] of members) if (id !== except) member.send(packet)
  }
  function join(id: string, send: Output) {
    const ts = Date.now()
    if (members.has(id)) return true
    if (members.size >= maximum) { send({ t: 'error', code: 'room_full', message: 'Room full' }); return false }
    const peer = { id, name: 'Player ' + (members.size + 1), meta: {}, state: null, joinedAt: ts }
    members.set(id, { peer, send, next: 0, since: ts, events: 0, writes: 0 })
    send({ t: 'welcome', protocol: 'scenedepot-rooms/1', gameId, roomCode, self: peer, hostId: host(), isHost: id === host(),
      peers: [...members.values()].map(m => m.peer), roomState: Object.fromEntries(roomState),
      limits: { plan: 'free', maxPlayersPerRoom: maximum, maxHz: L.maxHz, maxMessageBytes: L.maxMessageBytes, persistentState: false }, iceServers: [], ts })
    broadcast({ t: 'peer_join', peer, hostId: host(), ts }, id)
    return true
  }
  function leave(id: string) {
    if (members.delete(id)) broadcast({ t: 'peer_leave', peerId: id, hostId: host(), ts: Date.now() })
    if (!members.size) roomState.clear()
  }
  function input(from: string, text: string) {
    const m = members.get(from), ts = Date.now()
    if (!m || !fits(text, L.maxMessageBytes)) return
    const error = (code: string, message = code) => m.send({ t: 'error', code, message })
    if (ts - m.since >= 1000) { m.since = ts; m.events = m.writes = 0 }
    let p
    try { p = JSON.parse(text) } catch { return error('invalid_payload') }
    switch (p?.t) {
      case 'ping': if (Number.isSafeInteger(p.n)) m.send({ t: 'pong', n: p.n, ts }); return
      case 'state':
        if (!validCommand({ op: 'state', data: p.d })) return error('invalid_payload')
        if (ts < m.next - 2) return
        m.next = ts + 1000 / L.maxHz
        m.peer.state = p.d
        return broadcast({ t: 'state', from, d: p.d, ts }, from)
      case 'event': {
        if (++m.events > L.maxEventsPerSecond) return error('rate_limited')
        const { to = '*', echo = false, name, d = null } = p
        if (!validCommand({ op: 'event', name, data: d, to, echo })) return error('invalid_payload')
        const packet = { t: 'event', from, name, d, ts }
        if (to === '*') return broadcast(packet, echo ? undefined : from)
        if (echo && to !== from) m.send(packet)
        return members.get(to)?.send(packet)
      }
      case 'room_set': {
        if (++m.writes > L.maxRoomWritesPerSecond) return error('rate_limited')
        const { k, v, hostOnly = false } = p
        if (!validCommand({ op: 'roomSet', key: k, value: v, hostOnly })) return error('invalid_payload')
        if (hostOnly && host() !== from) return error('not_host', 'Only the room host can update hostOnly keys.')
        if (v === null) roomState.delete(k)
        else {
          if (!roomState.has(k) && roomState.size >= L.maxRoomKeys) return error('room_limit')
          roomState.set(k, v)
        }
        return broadcast({ t: 'room_state', k, v, from, ts })
      }
      default: error('invalid_payload')
    }
  }
  return { join, leave, input, size: () => members.size }
}

// A single same-origin tab holds the room lock. Remaining tabs re-welcome on
// coordinator loss; use the CLI relay for persistent state across host migration.
function previewTransport(gameId: string, code: string, maximum: number): LinkTransport {
  const key = `md-link:${gameId}:${code}`, id = crypto.randomUUID()
  const channel = new BroadcastChannel(key), controller = new AbortController()
  const seen = new Map<string, number>()
  let room: ReturnType<typeof localRoom> | undefined, welcomed = false
  function receive(packet: Record<string, unknown>) {
    if (packet.t === 'welcome') {
      if (welcomed) { transport.onclose?.(new CloseEvent('close')); return }
      welcomed = true
    }
    const data = JSON.stringify(packet)
    queueMicrotask(() => transport.onmessage?.(new MessageEvent('message', { data })))
  }
  function handle(from: string, text?: string) {
    if (!room) return
    if (text === 'leave') { seen.delete(from); room.leave(from); return }
    if (text) { room.input(from, text); return }
    const ok = room.join(from, packet => from === id ? receive(packet) : channel.postMessage({ to: from, packet }))
    if (ok) seen.set(from, Date.now())
  }
  function post(text?: string) {
    if (room) handle(id, text)
    else channel.postMessage({ from: id, text })
  }
  channel.onmessage = ({data}) => {
    if (data.to === id) receive(data.packet)
    else if (data.from) handle(data.from, data.text)
    else if (data.election && welcomed) transport.onclose?.(new CloseEvent('close'))
  }
  const beat = setInterval(() => {
    for (const [other, t] of seen) if (Date.now() - t > 30000) handle(other, 'leave')
    post()
  }, 1500)
  const transport: LinkTransport = { bufferedAmount: 0, onmessage: null, onclose: null, onerror: null,
    send: post, close() { post('leave'); clearInterval(beat); channel.close(); controller.abort() } }
  const { signal } = controller
  void navigator.locks.request(key, { signal }, async () => {
    if (welcomed) { transport.onclose?.(new CloseEvent('close')); return }
    room = localRoom(gameId, code, maximum)
    channel.postMessage({ election: true })
    post()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  }).catch(() => { if (!signal.aborted) transport.onerror?.(new Event('error')) })
  post()
  return transport
}
export function createPreview(gameId: string, maxPlayers?: number) {
  if (!maxPlayers || !Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 8 ||
      typeof BroadcastChannel === 'undefined' || !globalThis.navigator?.locks) return createNetBroker()
  return createNetBroker({ gameId, maxPlayers, createSocket: (id, code) => previewTransport(id, code, maxPlayers) })
}
