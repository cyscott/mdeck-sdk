import { MD01_NET_LIMITS as L, type MDeckNetPeer, type MDeckNetErrorCode, type MDeckNetClose, type MDeckNetSnapshot } from './net.ts'
import { plain, peerId, fits, decodeCommand, wire, roomCode, randomCode, isNetRx, txEnvelope, type MDeckNetDelivery, type MDeckNetRxEnvelope } from './netCodec.ts'
import { createNetPort, idleSnapshot } from './netPort.ts'

export interface LinkTransport {
  onmessage: ((event: MessageEvent) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: ((event: Event) => void) | null
  bufferedAmount: number
  send(data: string): void
  close(): void
}
export interface LinkOptions {
  gameId: string
  maxPlayers: number
  createSocket(gameId: string, code: string): LinkTransport
}
// Select only public roster fields. Never forward profile meta, signaling or relay config.
function sanitizePeer(raw: unknown): MDeckNetPeer {
  if (!plain(raw) || !peerId(raw.id)) throw Error('Invalid peer')
  const name = typeof raw.name === 'string' ? raw.name.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 28) : 'Player'
  return { id: raw.id, name, state: (raw.state ?? null) as MDeckNetPeer['state'] }
}
export function createNetBroker(options?: LinkOptions) {
  const idle = idleSnapshot(options?.maxPlayers)
  const facade = createNetPort(options?.maxPlayers, transmit)
  const snapshot = facade.snapshot
  let socket: LinkTransport | undefined, epoch = 0, disposed = false, attempts = 0
  let bridge: { session: string; post: (msg: MDeckNetRxEnvelope) => void } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined, flush: typeof timer, ping: ReturnType<typeof setInterval> | undefined
  // A frozen background iframe must not accumulate a gameplay message queue.
  // Keep the host projection up to date and resync the latest state on return.
  let suspended = false, dirty = false
  let state = '', nextState = 0, pingAt = 0, lastError = -Infinity
  let windowStart = 0, events = 0, writes = 0, inbound = 0, outbound = 0
  function count() {
    const now = performance.now()
    if (now - windowStart >= 1000) { windowStart = now; events = writes = inbound = outbound = 0 }
  }
  function deliver(value: MDeckNetDelivery) {
    const msg: MDeckNetRxEnvelope = { type: 'net:rx', session: bridge?.session ?? 'internal-md-link-broker', epoch, value }
    if (!isNetRx(msg)) throw Error('Invalid delivery')
    if (suspended && ['state', 'event', 'roomState', 'rtt'].includes(value.op)) dirty = true
    else bridge?.post(msg)
    facade.receive(epoch, value)
  }
  function report(code: MDeckNetErrorCode, terminal = false) {
    const now = performance.now()
    if (terminal || now - lastError > 500) {
      lastError = now
      deliver({ op: 'error', error: { code, message: code.replaceAll('_', ' '), recoverable: !terminal } })
    }
    return false
  }
  function cleanup() {
    ++epoch
    clearTimeout(timer); clearTimeout(flush); clearInterval(ping)
    dirty = false
    state = ''; nextState = pingAt = 0; flush = undefined
    const old = socket
    socket = undefined
    if (old) {
      old.onmessage = old.onclose = old.onerror = null
      old.close()
    }
  }
  function transition(status: MDeckNetSnapshot['status'], code: string | null) {
    deliver({ op: 'snapshot', snapshot: { ...idle, status, roomCode: code }, welcome: false })
  }
  function stop(reason: MDeckNetClose['reason'], error?: MDeckNetErrorCode) {
    const code = snapshot().roomCode
    if (!code) return
    cleanup()
    const retry = reason === 'disconnected' && attempts < 3
    if (retry) timer = setTimeout(() => connect(code, true), 1000 * 2 ** attempts++)
    transition(retry ? 'reconnecting' : idle.status, retry ? code : null)
    deliver({ op: 'close', detail: { reason, reconnecting: retry } })
    if (error) report(error, !retry)
  }
  function send(text: string) {
    if (!socket || !snapshot().connected) return false
    if (socket.bufferedAmount + text.length * 3 > L.maxBufferedBytes) return report('RATE_LIMITED')
    try { socket.send(text); return true } catch { stop('disconnected', 'TRANSPORT_ERROR'); return false }
  }
  function sendState() {
    flush = undefined
    if (!state) return
    const text = state
    state = ''
    nextState = performance.now() + Math.ceil(1000 / snapshot().limits.maxHz)
    send(text)
  }
  function transmit(text: string, generation: number) {
    const s = snapshot()
    if (!s.connected || epoch !== generation) return false
    count()
    if (++outbound > 512) { stop('protocol-error', 'RATE_LIMITED'); return false }
    const c = decodeCommand(text)
    if (!c) return report('INVALID_PAYLOAD')
    const packet = JSON.stringify(wire(c))
    if (!fits(packet, s.limits.maxMessageBytes)) return report('MESSAGE_TOO_LARGE')
    if (c.op === 'state') {
      state = packet
      if (!flush) {
        const wait = nextState - performance.now()
        if (wait <= 0) sendState()
        else flush = setTimeout(sendState, Math.ceil(wait))
      }
      return true
    }
    if (c.op === 'event') {
      if (++events > L.maxEventsPerSecond) return report('RATE_LIMITED')
      if (c.to !== '*' && !s.peers.some(p => p.id === c.to)) return report('UNKNOWN_PEER')
    } else {
      if (++writes > L.maxRoomWritesPerSecond) return report('RATE_LIMITED')
      if (c.hostOnly && !s.isHost) return report('NOT_HOST')
      if (!Object.hasOwn(s.roomState, c.key) && c.value !== null && Object.keys(s.roomState).length >= s.limits.maxRoomKeys) return report('ROOM_LIMIT')
    }
    return send(packet)
  }
  function welcome(m: Record<string, any>, code: string) {
    if (m.protocol !== 'scenedepot-rooms/1' || m.gameId !== options?.gameId || m.roomCode !== code ||
        !Array.isArray(m.peers) || !plain(m.limits) || !plain(m.roomState)) throw Error('Wrong room')
    const limits = { ...idle.limits, maxPlayers: Math.min(idle.limits.maxPlayers, Number(m.limits.maxPlayersPerRoom)),
      maxHz: Math.min(idle.limits.maxHz, Number(m.limits.maxHz)), maxMessageBytes: Math.min(idle.limits.maxMessageBytes, Number(m.limits.maxMessageBytes)) }
    if (![m.limits.maxPlayersPerRoom, m.limits.maxHz, m.limits.maxMessageBytes].every(n => Number.isSafeInteger(n) && Number(n) > 0)) throw Error('Invalid limits')
    if (m.peers.length > limits.maxPlayers) return stop('room-full', 'ROOM_FULL')
    const self = sanitizePeer(m.self), roster = m.peers.map(sanitizePeer)
    const peers = roster.filter(p => p.id !== self.id)
    if (peers.length !== roster.length - 1) throw Error('Missing self')
    clearTimeout(timer)
    attempts = 0
    ping = setInterval(() => {
      if (pingAt) return stop('disconnected', 'CONNECTION_TIMEOUT')
      pingAt = Date.now()
      send(JSON.stringify({ t: 'ping', n: pingAt }))
    }, L.pingIntervalMs)
    deliver({ op: 'snapshot', welcome: true, snapshot: { ...idle, limits, connected: true, status: 'connected',
      roomCode: code, self, peers, hostId: m.hostId, isHost: self.id === m.hostId, roomState: m.roomState as MDeckNetSnapshot['roomState'] } })
  }
  function incoming(data: unknown, code: string) {
    count()
    const s = snapshot()
    if (++inbound > 512 || !fits(data, s.connected ? L.maxMessageBytes + 512 : L.maxSnapshotBytes)) throw Error('Packet limit')
    const m = JSON.parse(data)
    if (m.t === 'error') {
      if (m.code === 'room_full') return stop('room-full', 'ROOM_FULL')
      if (!s.connected) return stop('protocol-error', 'CONNECTION_FAILED')
      return report(m.code === 'not_host' ? 'NOT_HOST' : m.code === 'rate_limited' ? 'RATE_LIMITED' : 'TRANSPORT_ERROR')
    }
    if (!s.connected) {
      if (m.t === 'welcome') welcome(m, code)
      return
    }
    const remote = (id: string) => s.peers.some(p => p.id === id)
    const known = (id: string) => id === s.self?.id || remote(id)
    if (m.from !== undefined && !known(m.from)) return
    switch (m.t) {
      case 'peer_join': {
        if (s.peers.length + 1 >= s.limits.maxPlayers) return
        const peer = sanitizePeer(m.peer)
        if (!known(peer.id) && known(m.hostId)) deliver({ op: 'peerJoin', peer, hostId: m.hostId })
        break
      }
      case 'peer_update': {
        const peer = sanitizePeer(m.peer)
        if (remote(peer.id)) deliver({ op: 'snapshot', welcome: false, snapshot: { ...s, peers: s.peers.map(p => p.id === peer.id ? peer : p) } })
        break
      }
      case 'peer_leave':
        if (remote(m.peerId) && known(m.hostId) && m.hostId !== m.peerId) deliver({ op: 'peerLeave', peerId: m.peerId, hostId: m.hostId })
        break
      case 'state': if (remote(m.from)) deliver({ op: 'state', from: m.from, data: m.d, ts: m.ts }); break
      case 'event': deliver({ op: 'event', from: m.from, name: m.name, data: m.d, ts: m.ts }); break
      case 'room_state':
        if (m.v !== null && !Object.hasOwn(s.roomState, m.k) && Object.keys(s.roomState).length >= s.limits.maxRoomKeys) return
        deliver({ op: 'roomState', key: m.k, value: m.v, from: m.from }); break
      case 'pong': if (pingAt && m.n === pingAt) { deliver({ op: 'rtt', ms: Math.max(0, Date.now() - pingAt) }); pingAt = 0 }; break
    }
  }
  function connect(code: string, retry = false) {
    if (!options || disposed) return
    cleanup()
    const generation = epoch
    transition(retry ? 'reconnecting' : 'connecting', code)
    if (epoch !== generation) return
    try {
      const active = socket = options.createSocket(options.gameId, code)
      timer = setTimeout(() => { if (generation === epoch) stop('disconnected', 'CONNECTION_TIMEOUT') }, L.welcomeTimeoutMs)
      active.onmessage = ({data}) => {
        if (generation !== epoch) return
        try { incoming(data, code) } catch { stop('protocol-error', 'PROTOCOL_ERROR') }
      }
      active.onerror = active.onclose = () => { if (generation === epoch) stop('disconnected', 'TRANSPORT_ERROR') }
    } catch { stop('disconnected', 'CONNECTION_FAILED') }
  }
  function joinRoom(raw: string) {
    const code = roomCode(raw)
    if (!code || !options || disposed || snapshot().roomCode) return false
    attempts = 0
    connect(code)
    return true
  }
  return { port: facade.port, snapshot, joinRoom, createRoom: () => joinRoom(randomCode()), leaveRoom: () => stop('left'),
    suspend(value: boolean) {
      suspended = value
      if (!value && dirty && bridge && snapshot().connected) {
        dirty = false
        bridge.post({ session: bridge.session, type: 'net:rx', epoch, value: { op: 'snapshot', snapshot: snapshot(), welcome: false } })
      }
    },
    attach(session: string, post: (msg: MDeckNetRxEnvelope) => void) {
      bridge = { session, post }
      return () => { if (bridge?.session === session) bridge = undefined }
    },
    accept(msg: unknown) {
      if (!bridge || !plain(msg) || msg.session !== bridge.session || msg.epoch !== epoch || !snapshot().connected) return false
      if (txEnvelope(msg)) return transmit(msg.value, msg.epoch)
      count()
      if (++outbound > 512) stop('protocol-error', 'INVALID_PAYLOAD')
      return false
    },
    dispose() { disposed = true; bridge = undefined; stop('disposed'); cleanup(); facade.dispose() },
  }
}
export type NetBroker = ReturnType<typeof createNetBroker>
