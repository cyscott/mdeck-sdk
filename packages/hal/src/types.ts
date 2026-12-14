import type { MDeckMultiplayerSpec, MDeckNetPort } from './net.ts'

export interface CartridgeSpec {
  readonly multiplayer?: MDeckMultiplayerSpec
  readonly id: string
  readonly catalogNo: string
  readonly title: string
  readonly subtitle: string
  readonly genre: string
  readonly category: string
  readonly placeholder?: boolean
  readonly boxAspect?: 'portrait' | 'landscape'
  readonly players: string
  readonly creator: string
  readonly releaseYear: string
  readonly description: string
  readonly controlsSummary: readonly string[]
  readonly coverArtUrl: string
  readonly screenshots?: readonly { readonly url: string; readonly caption: string }[]
  readonly tagline?: string
  readonly features?: readonly string[]
  readonly shellHex: string
  readonly shellAttenuationHex: string
  readonly shellTransmission: number
  readonly shellRoughness: number
  readonly pcbHex: string
  readonly accentHex: string
  readonly sdkRequired: string
  readonly compatible: boolean
  readonly errorMessage?: string
  readonly saveSchema: number
}

export interface MDeckInputState {
  /** Horizontal steer / roll / left-right (-1 left to +1 right) */
  steer: number
  /** Vertical pitch / up-down (-1 up to +1 down) */
  vertical: number
  /** Throttle 0..1 */
  throttle: number
  /** Brake / reverse 0..1 */
  brake: number
  /** Primary action / nitro boost / A button */
  boost: boolean
  /** Secondary action / drift / handbrake / barrel roll / B button */
  drift: boolean
  /** Edge-triggered camera cycle (C / Y button) */
  cameraToggle: boolean
  /** Edge-triggered system menu / pause (Esc / M / Start) */
  pausePressed: boolean
  /** Raw gamepad snapshot for Pad Check diagnostic */
  gamepadConnected: boolean
  gamepadName: string
  rawAxes: number[]
  rawButtons: boolean[]
  rawButtonValues?: number[]
  /** Active virtual/hardware button visual indicators for the 3D controller */
  buttons: {
    a: boolean
    b: boolean
    c: boolean
    d: boolean
    m: boolean
    left: boolean
    right: boolean
    up: boolean
    down: boolean
  }
}

export interface MDeckSavePort {
  read(): string | null
  write(value: string): void
}

export interface MDeckGameHost {
  readonly net: MDeckNetPort
  readonly cartridge: CartridgeSpec
  readonly save: MDeckSavePort
  readonly audioContext: AudioContext | null
  isMuted(): boolean
  isCRTEnabled(): boolean
  setTelemetry(text: string): void
  requestPause(): void
  requestEject(): void
}

export interface MDeckGameInstance {
  /** Initialize Three.js / WebGL or 2D rendering into the dedicated game canvas */
  mount(canvas: HTMLCanvasElement, hudContainer: HTMLElement, host: MDeckGameHost): Promise<void> | void
  /** Advance simulation by deltaSeconds (clamped safely by runtime) */
  update(dt: number, input: Readonly<MDeckInputState>): void
  /** Draw current frame onto the game canvas */
  render(): void
  /** Handle viewport resize */
  resize(width: number, height: number): void
  /** Notify pause state change (silence audio loops, freeze physics) */
  setPaused(paused: boolean): void
  /** Toggle retro 640x480 / CRT aesthetic mode */
  setCRTFilter(enabled: boolean): void
  /** Toggle mute */
  setMuted(muted: boolean): void
  getRenderStats?(): MDeckRenderStats
  /** Release ALL GPU geometries, materials, textures, audio nodes, and DOM HUD */
  dispose(): void
}

export type MDeckGameFactory = () => MDeckGameInstance

export interface CartridgeAsset {
  path: string
  bytes: number
  sha256: string
  width?: number
  height?: number
  mime?: string
}

export interface CartridgeManifestV1 {
  readonly multiplayer?: MDeckMultiplayerSpec
  format: 1
  gameId: string
  releaseId: string
  version: string
  title: string
  creator: string
  sdk: { min: string; maxExclusive: string }
  entry: string
  assets: CartridgeAsset[]
  controls: string[]
  artwork: string
  shell: string
  saveSchema: number
}
export interface CartridgeManifestV2 extends Omit<CartridgeManifestV1, 'format'> {
  format: 2
  engine?: string
  description?: string
  genre?: string
  screenshots?: string[]
  residentBytes?: number
}
export type CartridgeManifest = CartridgeManifestV1 | CartridgeManifestV2

export interface MDeckRenderStats {
  triangles: number
  calls: number
  geometries: number
  textures: number
  textureVramBytes?: number
}
export interface MDeckBudgetViolation {
  metric: 'triangles' | 'fps' | 'textureVramBytes'
  severity: 'warning' | 'fault'
  value: number
  limit: number
}
export interface MDeckTelemetrySnapshot extends MDeckRenderStats {
  fps: number
  frameTimeMs: number
  textureVramBytes: number
  activeGpuObjects: number
  violations: readonly MDeckBudgetViolation[]
}
