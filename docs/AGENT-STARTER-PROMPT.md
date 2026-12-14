# Build my MDECK 01 game — SDK 0.2.0

Canonical prompt: https://raw.githubusercontent.com/cyscott/mdeck-sdk/main/docs/AGENT-STARTER-PROMPT.md

**Game brief:** [Paste my idea here, or use the default below.]

You are my game programmer and release engineer. Build a small, original, playable MDECK 01 (MD-01) cartridge for https://mdeck.games. Deliver working files, not a design proposal. This is Option A: it works with ChatGPT, Claude, Codex, Antigravity, Cursor, Freehand or another assistant. No Makebelieve, proprietary IDE, MCP connection or web access is required to write the game.

If my brief is empty, build **Beacon Loop**: steer a little ferry between five illuminated buoys in order within 45 seconds. Use arrows or the left stick to move, A for a limited dash. Signal the next buoy by shape as well as color. Show remaining time, gate count and best clear time. Offer an immediate retry on a fresh A press after a win or timeout. Draw the harbour with Canvas 2D primitives and supply original cover art as a local SVG. Start with a playable round, not a title screen.

## Get the public SDK

Use the current checkout if available. Otherwise, with Git, Node.js 24+ and npm, run `git clone https://github.com/cyscott/mdeck-sdk.git`, enter `mdeck-sdk` and run `npm ci`. Run all commands from that root. Use `npx mdeck` for the local CLI. Create the game directly under this root so it can use the workspace libraries. Do not install individual @mdeck packages from npm. Preview with `npx vite beacon-loop`. For the supplied templates, `npm run cartridge -- beacon-loop out/beacon-loop.mcart` builds, validates and packs the factory and cover in one step. Adapt these paths to the game name. If using this command, skip the separate stage and pack commands below and validate the resulting archive.

## Work in this order

1. State the objective, input map, chosen renderer and win/retry conditions in four lines, then implement them. If a detail is unspecified, make a small reversible choice. Keep an existing project's identity, save compatibility and unrelated edits intact.
2. If you can read files, inspect the installed SDK 0.2.0 types and the template first. Sources: https://github.com/cyscott/mdeck-sdk (MIT), https://mdeck.games/llms.txt and https://mdeck.games/docs. If offline, use the contracts below. Do not invent package methods or claim to have fetched anything you could not read.
3. Use an empty project or an approved existing workspace. For Node.js 24+ with the SDK CLI available, start with `mdeck init beacon-loop --template minimal-2d`. For other engines use the matching template below. If you cannot run commands, output a complete file tree with each file in a named code block and exact local setup instructions. No ellipses, placeholder assets or missing glue code.
4. Implement `game.ts` with `export function createGame(): MDeckGameInstance` and `export default createGame`. Keep all mutable state per instance. Import types from `@mdeck/hal` when installed. Use the SDK template's local preview or provide a separate trusted preview using `mountDevHarness(root, createGame, { cartridge: { id, title, saveSchema } })` from `@mdeck/hal`. The development harness is not the cartridge. Do not put host-only code in the game.
5. Deliver a working preview, `cartridge.json`, actual local cover, source, build instructions and a clean staged release directory or a script that generates it. Bundle the game entry and dependencies as executable local JavaScript, keeping the factory export. Update the staged descriptor to the actual entry path. Never deliver a browser script that requires an in-browser TypeScript compiler. Leave build tools, credentials, previews and development servers outside the release.
6. Validate, inspect, repair and pack as described below. Include a short player guide, test results, budget ledger and remaining checks. Do not upload, publish, accept terms or attest to rights on my behalf.

## Engine choice

| Package | Choose for | Starting point |
| --- | --- | --- |
| `@mdeck/hal` | Direct Canvas 2D, WebGL 2, Three.js, Pixi or Rust/C++ compiled to WebAssembly | `minimal-2d`; default to Canvas 2D when uncertain |
| `@mdeck/velocity` | Driving and spline tracks | `velocity-racer`; `TrackSpline`, `ArcadeVehiclePhysics`, `ChaseCameraRig` |
| `@mdeck/horizon` | Flight, rings and open zones | `horizon-flight`; `ArcadeFlightPhysics`, `SweptGateCourse`, `OpenZoneManager` |
| `@mdeck/stage` | Three.js scenes, camera rails, triggers and dialogue | `stage-3d`; `Stage3D`, `ZoneTriggerSystem`, `DialogueRunner` |
| `@mdeck/audio` | Optional procedural effects, motor and music | `new SoundEngine(host.audioContext)`; `beep(660)`, `update()`, `setPaused`, `setMuted`, `dispose` |

## TypeScript contract

Use these declarations as a reference, not a second runtime. `getRenderStats` is optional in the SDK; the eight other instance callbacks are required. The read-only `CartridgeSpec` is supplied by the host and is not the authoring JSON schema.

```ts
import type { MDeckMultiplayerSpec, MDeckNetPort } from '@mdeck/hal'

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

export interface MDeckRenderStats {
  triangles: number
  calls: number
  geometries: number
  textures: number
  textureVramBytes?: number
}
```

## Runtime rules

- The host owns the frame loop. `mount` binds only the supplied canvas, HUD and host. `update(dt, input)` simulates in seconds; `render()` only draws. No second animation loop, raw keyboard hooks, global control polling or host DOM access. Guard late asynchronous completion after eject.
- `steer` is -1 left to +1 right; `vertical` is -1 up to +1 down. WASD/arrows, D-pad or left stick. `throttle` and `brake` are 0..1, already combining vertical input and triggers 7/6. Normalize diagonal movement. Use `dt` for speeds and timers.
- A = `boost` (Space/Enter/NumpadEnter, pad 0); B = `drift` (either Shift, pad 1). These are held states: remember the previous value for one-shot actions. C = `cameraToggle` (C, pad 3) is already an edge. D = `buttons.d` (X, pad 2). M = `pausePressed` (Escape/M, pad 9 or 16) belongs to the OS; do not depend on receiving it in game code. Make all essential actions possible on touch.
- Start at 640 × 480, 4:3 CRT. Handle `resize` and `setCRTFilter` in either order; preserve the logical playfield in optional HD. Keep text legible and use shape plus color for important cues.
- Pause freezes simulation and silences voices. Mute and pause are independent. A null/suspended audio context is normal. Never close the console context. Dispose every owned source, resource, listener, timer and HUD child; never remove the supplied surfaces.
- Use only `host.save.read()` and `host.save.write(string)`. Handle missing, corrupt and incompatible data without crashing or automatically erasing unknown versions. Count `new TextEncoder().encode(serialized).byteLength` after serialization. Save at a checkpoint, not every frame. No storage dependency for play.

## Optional MD-Link play

Only when requested, use the `link-coop` template and read https://mdeck.games/docs/multiplayer or `read_contract({ name: "net" })`. Add `"multiplayer": { "maxPlayers": 4, "mode": "coop" }` to the descriptor and forward it to the preview. Keep solo play immediate even in offline Stage 2 QA. The console owns room consent and transport. Use only `host.net`, never a web networking client. Validate remote samples, send at most 15 Hz, smooth with `interpolatePose` and unsubscribe in `dispose`. Test two tabs with one local `mdeck run` server, explicit join, pause, host departure and eject.

## MD-01 hard limits and fault codes

Hard cartridge violations mean the game will **NOT pack and will NOT boot**. Runtime operations such as an oversized save or prohibited connection are also refused. Target 60 fps, floor 30 fps, `0 <= dt <= 0.05` seconds. Target 100,000 visible triangles/frame, 150,000 profiler ceiling. Also check the static GLB triangle total. Hosted sandbox: `*.cart.mdeck.games` (for example `https://<releaseHash24>.cart.mdeck.games`), `sandbox="allow-scripts"`.

| Fault | Rule |
| --- | --- |
| E-01 `CART_TOO_LARGE` | Compressed `.mcart` at most 32 MiB (33,554,432 bytes). |
| E-02 `RESIDENT_RAM_EXCEEDED` | At most 128 MiB (134,217,728 bytes) uncompressed files plus decoded RGBA8 mipmapped textures. Budget `ceil(width × height × 4 × 4/3)` per image. |
| E-03 `ASSET_COUNT_EXCEEDED` | At most 256 files including descriptors; leave room for the generated manifest. |
| E-04 `TEXTURE_DIM_EXCEEDED` | Prefer 512 × 512; maximum 1024 × 1024 px including embedded GLB images. 1024² uses 4.00 MiB base / 5.33 MiB mipmapped. 2048² uses 16 / 21.33 MiB and is rejected. |
| E-05 `MCARD_SAVE_OVERFLOW` | 256 KiB (262,144 UTF-8 bytes) per `gameId` + `saveSchema`. |
| E-06 `SINGLE_ASSET_TOO_LARGE` | 16 MiB (16,777,216 bytes) maximum per uncompressed asset. |
| E-07 `SANDBOX_NETWORK_ESCAPE` | Zero external network calls. Use only packaged assets; the hosted `connect-src 'none'` policy blocks fetch. Bundle data, fonts, sound and code locally. |
| E-08 `SANDBOX_DOM_ESCAPE` | No `eval`, `new Function`, host DOM traversal, cookies or direct storage. Use the HAL. |
| E-09 `MANIFEST_INVALID` | Supply valid UTF-8 metadata with correct field types. |
| E-10 `SDK_INCOMPATIBLE` | Target SDK 0.2.0 within `[min, maxExclusive)`. |
| E-11 `ENTRY_OR_ART_MISSING` | Package both the actual entry and cover with exact path and case. |
| E-12 `DIGEST_MISMATCH` | Generate byte counts and SHA-256 from final files. Never guess hashes. |
| E-13 `INVALID_ASSET_PATH` | Unique normalized relative paths, at most 128 characters. No traversal, links or case-only duplicates. |
| E-14 `POLICY_OR_HASH_BLOCKED` | Use only authorized, supported content. Never evade a block. Review any policy or static geometry finding. |

## `cartridge.json` schema and example

Use the SDK template's Format 2 authoring shape. `format` is 2; `gameId`, `releaseId`, `version`, `title`, `creator`, `entry`, `artwork` and `shell` are strings. Use a stable lowercase hyphenated game slug, distinct release ID, SemVer game version and SDK range strings. `controls` is a string array; `saveSchema` is a nonnegative integer (start at 1). `assets` is an array of `{ path: string; bytes: number; sha256: string }` with optional `width`, `height` and `mime`; leave it empty in source rather than guessing. Optional fields: `engine`, `description`, `genre` (strings), `screenshots` (string array), `residentBytes` (number). The CLI also accepts the development alias `id`; do not set conflicting IDs.

```json
{
  "format": 2,
  "gameId": "beacon-loop",
  "releaseId": "beacon-loop-r1",
  "version": "1.0.0",
  "title": "Beacon Loop",
  "creator": "Independent",
  "engine": "hal",
  "sdk": { "min": "0.2.0", "maxExclusive": "0.3.0" },
  "entry": "game.ts",
  "assets": [],
  "controls": ["Arrows or left stick: move", "A: dash"],
  "artwork": "cover.svg",
  "shell": "violet",
  "saveSchema": 1
}
```

For this example compile `game.ts` to `stage/game.js`, copy the cover and write `stage/cartridge.json` with `entry` set to `game.js`. If the selected template requires a different entry, keep its verified export convention. The release packer generates Format 1 `manifest.json` with file lengths and SHA-256 values. Do not include a stale manifest or a self-digest.

## Verification and delivery

From the parent of the prepared `stage` folder, run with `@mdeck/cli` or the SDK checkout's `node packages/cli/bin/mdeck.mjs` in place of `mdeck`:

```sh
mdeck validate ./stage --json
mdeck inspect ./stage
mdeck pack ./stage --out ./out/beacon-loop.mcart
mdeck validate ./out/beacon-loop.mcart
mdeck publish-check ./out/beacon-loop.mcart
```

Adapt filenames to my title. Fix actual errors, not validator settings. With `@mdeck/mcp` available, call `read_contract` with `name: "hal"`, then `inspect_assets` and `validate_project` with the absolute `projectDir`. A `check_budget` estimate is not a pass. Manual checks: boot twice, play to win and loss, retry, test touch and pad, resize CRT/HD, pause while moving, mute through restart, reload saves, reject an oversized save, eject during load and check for stale voices or objects. See https://mdeck.games/docs/trc.

Play the exact archive locally with `mdeck run ./out/my-game.mcart --watch` (adapt the filename) or `npm run play` in the starter ZIP. With SDK MCP, use `mdeck_run_cartridge` with the absolute `path` and return the loopback URL. Verify the forced 3.4-second MD-01 boot sequence on launch and every reboot or watched repack. Stop with Ctrl+C or `mdeck_stop_cartridge` using the returned `url` when testing is complete.

Tell me how to drag the finished `.mcart` onto the 3D MDeck 01 console at https://mdeck.games/play for a local test. For public distribution, direct me to https://mdeck.games/login and https://mdeck.games/studio for the Game Box, shell preset, release version and MDeck Seal of Quality review. Do not submit anything.

End with the paths, commands run, measured versus estimated budgets, faults and fixes, archive digest if generated, and tests still pending. If you cannot use tools, label the result **not run** and give me the precise commands. Never invent a successful build, device test, digest or publication. Begin implementation now.
