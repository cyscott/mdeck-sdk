---
docId: MD01-DOC-03
slug: hal
section: Core SDK & Engines
order: 4
title: Core HAL Reference (@mdeck/hal)
summary: Implement one game factory, bind the host ports, and return all resources at eject.
---

## 1. Calling convention

**MD-01 · SDK 0.2.0.** The hardware abstraction layer (HAL) is the boundary between a cartridge and MDeck OS. The game supplies a factory. Each call must return a fresh instance. The host owns the animation loop; do not start a second `requestAnimationFrame` chain.

```ts
import type { CartridgeSpec, MDeckInputState, MDeckNetPort } from '@mdeck/hal'

export interface MDeckSavePort {
  read(): string | null
  write(value: string): void
}

export interface MDeckGameHost {
  readonly cartridge: CartridgeSpec
  readonly save: MDeckSavePort
  readonly net: MDeckNetPort
  readonly audioContext: AudioContext | null
  isMuted(): boolean
  isCRTEnabled(): boolean
  setTelemetry(text: string): void
  requestPause(): void
  requestEject(): void
}

export interface MDeckRenderStats {
  triangles: number
  calls: number
  geometries: number
  textures: number
  textureVramBytes?: number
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
```

The SDK adds optional `getRenderStats()` to the eight required console callbacks. Omit it for a basic game or supply [profiler counters](https://mdeck.games/docs/graphics); the console does not infer GPU use from a missing report.

`CartridgeSpec` is the host's read-only catalogue description, not a writable package manifest. In particular `host.cartridge.id` identifies the game and `host.cartridge.saveSchema` selects the record. `MDeckInputState` is the [controller snapshot](https://mdeck.games/docs/input).

## 2. Session timing

```text
 factory() -> mount (await) -> resize -> setCRTFilter -> setMuted
                  |                                      |
             fail/eject                                  v
                  |           +------- sample input <----+
                  |           |             |
                  |        menu edge     update(dt, input)
                  |           |             |
                  |           v          render -> next sample
                  |       setPaused(true)
                  |           +-- resume -> setPaused(false) -> new clock base
                  v
             dispose <------- eject or restart from active session
                               restart -> new factory call
```

This sequence describes the console runtime, not a required setter order. The SDK development harness can send `setMuted`, `setPaused(false)` and CRT state before the initial resize. Initialize all ports in `mount` and tolerate repeated notifications.

The reference runtime samples input before `update`. A menu edge diverts the frame to pause. A request to pause during `update` can suppress the following `render`. Do not commit essential state in `render`. The runtime bounds elapsed time in seconds to `[0, 0.05]`; it does not guarantee a constant 1/60 step. An integrator that needs fixed ticks should accumulate `dt`, not count frames.

| Port | Contract | Caller responsibility |
| --- | --- | --- |
| `cartridge` | `readonly CartridgeSpec` property | Read set-up metadata; do not derive storage keys or file URLs from it. |
| `net` | `MDeckNetPort` | Always present. Check `connected` before sending. See [MD-Link](https://mdeck.games/docs/multiplayer). |
| `save` | `MDeckSavePort` | Handle `null`; `write` returns no receipt. See [MCard](https://mdeck.games/docs/mcard). |
| `audioContext` | `AudioContext` or `null` | Share, never close; a suspended or missing device is valid. |
| `isMuted()`, `isCRTEnabled()` | Current boolean settings | Initialize during mount; honor subsequent setters independently. |
| `setTelemetry(text)` | Short status text to the console | Send changes such as `LAP 2/3`, not a per-pixel log. |
| `requestPause()`, `requestEject()` | Requests to the host, both return `void` | Return to the host; do not assume immediate destruction or manipulate the menu. |

### Optional room play

Read `host.net.available` for capability and `connected` for admission. An unavailable or offline port lets the same factory start immediately; `sendState`, `sendEvent` and `setRoomState` return `false` while disconnected. The console owns joining. Read `self` separately from the remote `peers` array. Late `on('welcome', listener)` subscriptions replay the live snapshot asynchronously. Keep the returned unsubscribe for disposal.

Import `interpolatePose` from `@mdeck/hal` for remote poses. `interpolatePose(previous, next, alpha)` blends position and shortest-arc yaw. Validate samples first. [MD01-DOC-09](https://mdeck.games/docs/multiplayer) lists every callback, limit and return value.

## 3. Minimal Canvas 2D device test

This factory checks steering, timing, CRT switching and restart. It uses no audio, listeners or child HUD elements. Supply the entry export required by your [packaging template](https://mdeck.games/docs/packaging).

```ts
import type { MDeckGameFactory } from '@mdeck/hal'

export const createGame: MDeckGameFactory = () => {
  let g: CanvasRenderingContext2D | undefined
  let x = 320, w = 640, h = 480, crt = true, paused = false
  function configure() {
    if (!g) return
    const c = g.canvas
    c.width = crt ? 640 : Math.max(1, Math.round(w))
    c.height = crt ? 480 : Math.max(1, Math.round(h))
    const s = Math.min(c.width / 640, c.height / 480)
    g.setTransform(s, 0, 0, s, (c.width - 640*s)/2, (c.height - 480*s)/2)
  }
  return {
    mount(canvas, _hud, host) {
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas 2D unavailable')
      g = ctx
      crt = host.isCRTEnabled()
      configure()
      host.setTelemetry('PAD READY')
    },
    update(dt, input) {
      if (!paused) x = Math.max(8, Math.min(632, x + input.steer * 180 * dt))
    },
    render() {
      if (!g) return
      g.fillStyle = '#101828'
      g.fillRect(0, 0, 640, 480)
      g.fillStyle = '#ff8240'
      g.fillRect(x - 8, 232, 16, 16)
    },
    resize(width, height) { w = width; h = height; configure() },
    setPaused(value) { paused = value },
    setCRTFilter(value) { crt = value; configure() },
    setMuted(_value) { /* silent test */ },
    dispose() {
      if (g) {
        g.resetTransform()
        g.clearRect(0, 0, g.canvas.width, g.canvas.height)
      }
      g = undefined
    },
  }
}
export default createGame
```

At full deflection, one second of accumulated simulation moves the marker 180 logical pixels until it reaches a limit. Eject and boot again: it must start at 320. A different start position indicates shared mutable state outside the factory.

## 4. Ownership on failure

`mount` may return a promise; the other required instance methods return `void`. Register cleanup as resources are allocated. Disposal can precede completion of an asynchronous mount. Mark the instance dead synchronously, cancel pending work and release any late result instead of attaching it. Make repeated cleanup harmless.

| Release | Leave intact |
| --- | --- |
| Owned geometry, buffers, materials, textures, targets, renderer state | Supplied canvas and its parent |
| Game voices, gain nodes and scheduled sources | Console audio context and system sounds |
| Game HUD children, handlers, timers and pending jobs | Host HUD container, input manager and system controls |

Verify with [TRC](https://mdeck.games/docs/trc) restart and eject tests. The same rules apply to [official engines](https://mdeck.games/docs/engines) and custom WebAssembly adapters.
