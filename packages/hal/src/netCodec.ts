import { MD01_NET_LIMITS as L, type MDeckNetSnapshot, type MDeckNetValue, type MDeckNetObject, type MDeckNetPeer, type MDeckNetError, type MDeckNetClose } from './net.ts'

export type MDeckNetCommand =
  | { op: 'state'; data: MDeckNetObject }
  | { op: 'event'; name: string; data: MDeckNetValue; to: string; echo: boolean }
  | { op: 'roomSet'; key: string; value: MDeckNetValue; hostOnly: boolean }
export type MDeckNetDelivery =
  | { op: 'snapshot'; snapshot: MDeckNetSnapshot; welcome: boolean }
  | { op: 'peerJoin'; peer: MDeckNetPeer; hostId: string }
  | { op: 'peerLeave'; peerId: string; hostId: string | null }
  | { op: 'state'; from: string; data: MDeckNetObject; ts: number }
  | { op: 'event'; from: string; name: string; data: MDeckNetValue; ts: number }
  | { op: 'roomState'; key: string; value: MDeckNetValue; from: string }
  | { op: 'rtt'; ms: number }
  | { op: 'close'; detail: MDeckNetClose }
  | { op: 'error'; error: MDeckNetError }
export interface MDeckNetTxEnvelope { session: string; type: 'net:tx'; epoch: number; value: string }
export interface MDeckNetRxEnvelope { session: string; type: 'net:rx'; epoch: number; value: MDeckNetDelivery }

const encoder = new TextEncoder()
export function fits(text: unknown, cap: number): text is string {
  return typeof text === 'string' && text.length <= cap && encoder.encode(text).length <= cap
}
export function plain(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null)
}
export function exact(x: unknown, keys: string): x is Record<string, unknown> {
  if (!plain(x)) return false
  const fields = keys.split(' ')
  return Object.keys(x).length === fields.length && fields.every(k => Object.hasOwn(x, k))
}
const safeKey = (k: string) => k !== '__proto__' && k !== 'prototype' && k !== 'constructor'
export const label = (v: unknown): v is string => typeof v === 'string' && safeKey(v) && /^[a-z\d_][a-z\d_.:-]{0,47}$/i.test(v)
export const peerId = (v: unknown): v is string => typeof v === 'string' && safeKey(v) && /^[a-z\d_-]{1,96}$/i.test(v)
export function roomCode(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z\d]{4,8}$/i.test(value.trim())) return null
  return value.trim().toUpperCase()
}
export function randomCode() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ'
  let code = ''
  while (code.length < 4) {
    const n = crypto.getRandomValues(new Uint8Array(1))[0]!
    if (n < 256 - 256 % letters.length) code += letters[n % letters.length]
  }
  return code
}
// Check before serialization: no accessors, holes, cycles or implicit JSON conversions.
export function validValue(value: unknown): value is MDeckNetValue {
  let nodes = 0, chars = 0
  const path = new Set<object>()
  function visit(v: unknown, depth: number): boolean {
    if (++nodes > L.maxNodes || depth > L.maxDepth) return false
    if (typeof v === 'string') return (chars += v.length) <= L.maxMessageBytes
    if (typeof v !== 'object' || v === null) return v === null || typeof v === 'boolean' || Number.isFinite(v)
    if (path.has(v)) return false
    const array = Array.isArray(v)
    if (array ? v.length > L.maxArrayLength || Object.getPrototypeOf(v) !== Array.prototype : !plain(v)) return false
    const keys = Reflect.ownKeys(v)
    if (array ? keys.length !== v.length + 1 : keys.length > L.maxObjectKeys) return false
    path.add(v)
    for (const k of keys) {
      if (typeof k !== 'string' || !safeKey(k) || (chars += k.length) > L.maxMessageBytes) return false
      if (array && k === 'length') continue
      if (array && (!/^(0|[1-9]\d*)$/.test(k) || +k >= v.length)) return false
      const desc = Object.getOwnPropertyDescriptor(v, k)
      if (!desc?.enumerable || !('value' in desc) || !visit(desc.value, depth + 1)) return false
    }
    path.delete(v)
    return true
  }
  try { return visit(value, 0) && fits(JSON.stringify(value), L.maxMessageBytes) } catch { return false }
}
export function validCommand(c: unknown): c is MDeckNetCommand {
  if (!plain(c)) return false
  switch (c.op) {
    case 'state': return exact(c, 'op data') && plain(c.data) && validValue(c.data)
    case 'event': return exact(c, 'op name data to echo') && label(c.name) && (c.to === '*' || peerId(c.to)) && typeof c.echo === 'boolean' && validValue(c.data)
    case 'roomSet': return exact(c, 'op key value hostOnly') && label(c.key) && typeof c.hostOnly === 'boolean' && validValue(c.value)
    default: return false
  }
}
export function wire(c: MDeckNetCommand) {
  if (c.op === 'state') return { t: 'state', d: c.data }
  if (c.op === 'event') return { t: 'event', name: c.name, d: c.data, to: c.to, echo: c.echo }
  return { t: 'room_set', k: c.key, v: c.value, hostOnly: c.hostOnly }
}
export function decodeCommand(text: unknown): MDeckNetCommand | null {
  if (!fits(text, L.maxMessageBytes)) return null
  try {
    const c: unknown = JSON.parse(text)
    return validCommand(c) && fits(JSON.stringify(wire(c)), L.maxMessageBytes) ? c : null
  } catch { return null }
}
function envelope(x: unknown, direction: string): x is Record<string, unknown> {
  return exact(x, 'session type epoch value') && x.type === direction && typeof x.session === 'string' &&
    /^[a-z\d_-]{22,128}$/i.test(x.session) && Number.isSafeInteger(x.epoch) && Number(x.epoch) >= 0
}
export function txEnvelope(x: unknown): x is MDeckNetTxEnvelope {
  return envelope(x, 'net:tx') && typeof x.value === 'string'
}
export function isNetTx(x: unknown): x is MDeckNetTxEnvelope {
  return txEnvelope(x) && decodeCommand(x.value) !== null
}
const natural = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
const range = (n: unknown, max: number) => natural(n) && Number(n) > 0 && Number(n) <= max
function validPeer(p: unknown): p is MDeckNetPeer {
  return exact(p, 'id name state') && peerId(p.id) && fits(p.name, 112) && (p.state === null || (plain(p.state) && validValue(p.state)))
}
export function validSnapshot(s: unknown): s is MDeckNetSnapshot {
  if (!exact(s, 'available connected status roomCode self hostId isHost peers roomState limits rttMs')) return false
  const l = s.limits
  if (!exact(l, 'maxPlayers maxHz maxMessageBytes maxRoomKeys') || !range(l.maxPlayers, L.maxPlayers) || l.maxPlayers === 1 ||
      !range(l.maxHz, L.maxHz) || !range(l.maxMessageBytes, L.maxMessageBytes) || !range(l.maxRoomKeys, L.maxRoomKeys)) return false
  if (!Array.isArray(s.peers) || s.peers.length >= Number(l.maxPlayers) || !s.peers.every(validPeer) ||
      !plain(s.roomState) || Object.keys(s.roomState).length > Number(l.maxRoomKeys) ||
      !Object.entries(s.roomState).every(([k, v]) => label(k) && validValue(v))) return false
  if (typeof s.status !== 'string' || !['unavailable','offline','connecting','connected','reconnecting'].includes(s.status) ||
      s.connected !== (s.status === 'connected') || s.available !== (s.status !== 'unavailable') ||
      (s.rttMs !== null && !natural(s.rttMs))) return false
  if (['offline','unavailable'].includes(s.status) ? s.roomCode !== null : !s.roomCode || roomCode(s.roomCode) !== s.roomCode) return false
  if (!s.connected) return s.self === null && s.hostId === null && s.isHost === false && !s.peers.length && !Object.keys(s.roomState).length && s.rttMs === null
  if (!validPeer(s.self) || !peerId(s.hostId)) return false
  const ids = new Set([s.self.id, ...s.peers.map(p => p.id)])
  return ids.size === s.peers.length + 1 && ids.has(s.hostId) && s.isHost === (s.self.id === s.hostId)
}
function validDelivery(v: unknown) {
  if (!plain(v)) return false
  switch (v.op) {
    case 'snapshot': return exact(v, 'op snapshot welcome') && validSnapshot(v.snapshot) && typeof v.welcome === 'boolean' && (!v.welcome || v.snapshot.connected)
    case 'peerJoin': return exact(v, 'op peer hostId') && validPeer(v.peer) && peerId(v.hostId)
    case 'peerLeave': return exact(v, 'op peerId hostId') && peerId(v.peerId) && (v.hostId === null || peerId(v.hostId))
    case 'state': return exact(v, 'op from data ts') && peerId(v.from) && plain(v.data) && validValue(v.data) && natural(v.ts)
    case 'event': return exact(v, 'op from name data ts') && peerId(v.from) && label(v.name) && validValue(v.data) && natural(v.ts)
    case 'roomState': return exact(v, 'op key value from') && peerId(v.from) && label(v.key) && validValue(v.value)
    case 'rtt': return exact(v, 'op ms') && natural(v.ms)
    case 'close': return exact(v, 'op detail') && exact(v.detail, 'reason reconnecting') && typeof v.detail.reconnecting === 'boolean' && typeof v.detail.reason === 'string' && ['left','disconnected','room-full','protocol-error','disposed'].includes(v.detail.reason)
    case 'error': return exact(v, 'op error') && exact(v.error, 'code message recoverable') && typeof v.error.recoverable === 'boolean' && fits(v.error.message, 256) && typeof v.error.code === 'string' &&
      ['INVALID_PAYLOAD','MESSAGE_TOO_LARGE','RATE_LIMITED','NOT_HOST','UNKNOWN_PEER','ROOM_FULL','ROOM_LIMIT','CONNECTION_FAILED','CONNECTION_TIMEOUT','PROTOCOL_ERROR','TRANSPORT_ERROR'].includes(v.error.code)
    default: return false
  }
}
export function isNetRx(x: unknown): x is MDeckNetRxEnvelope {
  if (!envelope(x, 'net:rx') || !validDelivery(x.value)) return false
  try { return fits(JSON.stringify(x.value), L.maxSnapshotBytes) } catch { return false }
}
