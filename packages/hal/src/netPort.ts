import { MD01_NET_LIMITS as L, type MDeckNetLimits, type MDeckNetSnapshot, type MDeckNetPort, type MDeckNetEvents, type MDeckNetValue } from './net.ts'
import { validCommand, plain, fits, wire, isNetRx, type MDeckNetDelivery, type MDeckNetCommand } from './netCodec.ts'

export function idleSnapshot(maxPlayers?: number): MDeckNetSnapshot {
  const limits: MDeckNetLimits = { maxPlayers: maxPlayers ?? L.maxPlayers, maxHz: L.maxHz,
    maxMessageBytes: L.maxMessageBytes, maxRoomKeys: L.maxRoomKeys }
  return { available: !!maxPlayers, connected: false, status: maxPlayers ? 'offline' : 'unavailable',
    roomCode: null, self: null, hostId: null, isHost: false, peers: [], roomState: {}, limits, rttMs: null }
}
function freezeNet<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    for (const value of Object.values(x)) freezeNet(value)
    Object.freeze(x)
  }
  return x
}
// Only the facade escapes to the game. The reducer is shared by direct and isolated hosts.
export function createNetPort(maxPlayers: number | undefined, transmit: (text: string, epoch: number) => boolean) {
  let current = freezeNet(idleSnapshot(maxPlayers)), epoch = 0, disposed = false
  const listeners = new Map<string, Set<(...args: any[]) => void>>()
  function emit<K extends keyof MDeckNetEvents>(name: K, ...args: MDeckNetEvents[K]) {
    Array.from(listeners.get(name) ?? []).forEach(fn => { try { fn(...args) } catch { /* independent game subscribers */ } })
  }
  function send(c: MDeckNetCommand) {
    if (disposed || !current.connected || !validCommand(c)) return false
    const text = JSON.stringify(c)
    return fits(text, L.maxMessageBytes) && fits(JSON.stringify(wire(c)), current.limits.maxMessageBytes) && transmit(text, epoch)
  }
  const methods: Pick<MDeckNetPort, 'sendState'|'sendEvent'|'setRoomState'|'on'> = {
    sendState: data => send({ op: 'state', data }),
    sendEvent(name, data = null, options = {}) {
      if (!plain(options) || Object.keys(options).some(k => k !== 'to' && k !== 'echo')) return false
      const { to = '*', echo = false } = options
      return typeof to === 'string' && typeof echo === 'boolean' && send({ op: 'event', name, data, to, echo })
    },
    setRoomState(key, value, options = {}) {
      if (!plain(options) || Object.keys(options).some(k => k !== 'hostOnly')) return false
      const { hostOnly = false } = options
      return typeof hostOnly === 'boolean' && send({ op: 'roomSet', key, value, hostOnly })
    },
    on(type, fn) {
      if (disposed || typeof fn !== 'function') return () => {}
      const set = listeners.get(type) ?? new Set()
      listeners.set(type, set)
      const invoke = (...args: any[]) => (fn as Function)(...args)
      set.add(invoke)
      if (type === 'welcome' && current.connected) {
        const generation = epoch
        queueMicrotask(() => {
          if (!disposed && set.has(invoke) && current.connected && epoch === generation) {
            try { invoke(current) } catch { /* subscriber */ }
          }
        })
      }
      return () => { set.delete(invoke) }
    },
  }
  for (const key of Object.keys(current) as (keyof MDeckNetSnapshot)[]) {
    Object.defineProperty(methods, key, { enumerable: true, get: () => current[key] })
  }
  const port = Object.freeze(methods) as MDeckNetPort
  function receive(next: number, d: MDeckNetDelivery) {
    if (disposed || next < epoch || (next !== epoch && d.op !== 'snapshot')) return
    epoch = next
    freezeNet(d)
    const prev = current
    switch (d.op) {
      case 'snapshot':
        current = d.snapshot
        if (d.welcome) emit('welcome', current)
        break
      case 'peerJoin': case 'peerLeave': {
        const peers = d.op === 'peerJoin' ? [...prev.peers, d.peer] : prev.peers.filter(p => p.id !== d.peerId)
        current = freezeNet({ ...prev, peers, hostId: d.hostId, isHost: prev.self?.id === d.hostId })
        if (d.op === 'peerJoin') emit('peerJoin', d.peer)
        else emit('peerLeave', d.peerId)
        if (prev.hostId !== d.hostId) emit('hostChange', current.hostId, current.isHost)
        break
      }
      case 'state':
        current = freezeNet({ ...prev, peers: prev.peers.map(p => p.id === d.from ? { ...p, state: d.data } : p) })
        return emit('state', d.from, d.data, d.ts)
      case 'event': return emit('event', d.from, d.name, d.data, d.ts)
      case 'roomState': {
        const roomState: Record<string, MDeckNetValue> = { ...prev.roomState }
        if (d.value === null) delete roomState[d.key]
        else roomState[d.key] = d.value
        current = freezeNet({ ...prev, roomState })
        return emit('roomState', d.key, d.value, d.from)
      }
      case 'rtt': current = freezeNet({ ...prev, rttMs: d.ms }); break
      case 'close': return emit('close', d.detail)
      case 'error': return emit('error', d.error)
    }
    emit('status', current)
  }
  return { port, receive, snapshot: () => current, dispose() {
    disposed = true
    listeners.clear()
    current = freezeNet(idleSnapshot())
  } }
}
export function createOfflineNetPort() { return createNetPort(undefined, () => false).port }
export function guestNet(maxPlayers: number | undefined, session: string, channel: MessagePort) {
  const net = createNetPort(maxPlayers, (value, epoch) => {
    channel.postMessage({ session, type: 'net:tx', epoch, value })
    return true
  })
  channel.addEventListener('message', ({data}) => {
    if (data?.session === session && data.type === 'net:rx' && isNetRx(data)) net.receive(data.epoch, data.value)
  })
  return net
}
