/** Gameplay ABI. Room admission and transport control belong to the console. */
export type MDeckNetValue = null | boolean | number | string | readonly MDeckNetValue[] | MDeckNetObject
export interface MDeckNetObject { readonly [key: string]: MDeckNetValue }
export type MDeckMultiplayerMode = 'coop' | 'versus' | 'party' | 'mixed'
export interface MDeckMultiplayerSpec {
  readonly maxPlayers: number
  readonly mode: MDeckMultiplayerMode
}
export type MDeckNetStatus = 'unavailable' | 'offline' | 'connecting' | 'connected' | 'reconnecting'
export interface MDeckNetLimits {
  readonly maxPlayers: number
  readonly maxHz: number
  readonly maxMessageBytes: number
  readonly maxRoomKeys: number
}
export const MD01_NET_LIMITS = Object.freeze({
  maxPlayers: 8, maxHz: 15, maxMessageBytes: 8192, maxRoomKeys: 32,
  maxEventNameLength: 48, maxRoomKeyLength: 48, maxPeerIdLength: 96,
  maxDepth: 12, maxNodes: 1024, maxObjectKeys: 128, maxArrayLength: 256,
  maxEventsPerSecond: 20, maxRoomWritesPerSecond: 5, maxBufferedBytes: 65536,
  maxSnapshotBytes: 384 * 1024, welcomeTimeoutMs: 10000, pingIntervalMs: 15000,
} as const)
export interface MDeckNetPeer {
  readonly id: string
  readonly name: string
  readonly state: MDeckNetObject | null
}
export interface MDeckNetSnapshot {
  readonly available: boolean
  readonly connected: boolean
  readonly status: MDeckNetStatus
  readonly roomCode: string | null
  readonly self: MDeckNetPeer | null
  readonly hostId: string | null
  readonly isHost: boolean
  /** Remote peers only. */
  readonly peers: readonly MDeckNetPeer[]
  readonly roomState: MDeckNetObject
  readonly limits: MDeckNetLimits
  readonly rttMs: number | null
}
export interface MDeckNetEventOptions { readonly to?: string; readonly echo?: boolean }
export interface MDeckRoomStateOptions { readonly hostOnly?: boolean }
export type MDeckNetErrorCode = 'INVALID_PAYLOAD' | 'MESSAGE_TOO_LARGE' | 'RATE_LIMITED' | 'NOT_HOST'
  | 'UNKNOWN_PEER' | 'ROOM_FULL' | 'ROOM_LIMIT' | 'CONNECTION_FAILED' | 'CONNECTION_TIMEOUT'
  | 'PROTOCOL_ERROR' | 'TRANSPORT_ERROR'
export interface MDeckNetError {
  readonly code: MDeckNetErrorCode
  readonly message: string
  readonly recoverable: boolean
}
export interface MDeckNetClose {
  readonly reason: 'left' | 'disconnected' | 'room-full' | 'protocol-error' | 'disposed'
  readonly reconnecting: boolean
}
export interface MDeckNetEvents {
  welcome: [snapshot: MDeckNetSnapshot]
  peerJoin: [peer: MDeckNetPeer]
  peerLeave: [peerId: string]
  state: [peerId: string, data: MDeckNetObject, timestampMs: number]
  event: [peerId: string, name: string, data: MDeckNetValue, timestampMs: number]
  roomState: [key: string, value: MDeckNetValue, fromPeerId: string]
  hostChange: [hostId: string | null, isHost: boolean]
  status: [snapshot: MDeckNetSnapshot]
  close: [detail: MDeckNetClose]
  error: [error: MDeckNetError]
}
export interface MDeckNetPort extends MDeckNetSnapshot {
  /** True means accepted locally, not acknowledged by the server. */
  sendState(data: MDeckNetObject): boolean
  sendEvent(name: string, data?: MDeckNetValue, options?: MDeckNetEventOptions): boolean
  /** null deletes the key. */
  setRoomState(key: string, value: MDeckNetValue, options?: MDeckRoomStateOptions): boolean
  on<K extends keyof MDeckNetEvents>(type: K, listener: (...args: MDeckNetEvents[K]) => void): () => void
}
export interface MDeckNetPose { readonly x: number; readonly y: number; readonly z: number; readonly ry?: number }
export function interpolatePose<T extends MDeckNetPose>(previous: T | null | undefined, next: T, alpha = 0.25): T {
  const t = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0.25
  function mix(a: number | undefined, b: number | undefined, angle = false) {
    if (a === undefined || !Number.isFinite(a)) return b !== undefined && Number.isFinite(b) ? b : 0
    if (b === undefined || !Number.isFinite(b)) return a
    const d = b - a
    const value = angle ? a + t * Math.atan2(Math.sin(d), Math.cos(d)) : a * (1 - t) + b * t
    return Number.isFinite(value) ? value : b
  }
  return { ...next, x: mix(previous?.x, next.x), y: mix(previous?.y, next.y), z: mix(previous?.z, next.z),
    ...(next.ry === undefined ? {} : { ry: mix(previous?.ry, next.ry, true) }) }
}
