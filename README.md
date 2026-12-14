# MDeck 01 Developer Kit

**MD–01 / SDK 0.2.0** · [mdeck.games](https://mdeck.games) · [Developer manuals](./docs/) · [MIT](./LICENSE)

Build a cartridge for a 640 × 480 console with one controller contract, one memory card slot, and a frame budget you can measure. Start with a raw Canvas surface or use the supplied 3D engines. No console source tree, account, or remote asset service is needed to run the samples.

## 01 / Boot the workbench

Use **Node.js 24+** and npm. Clone the kit or [download the ZIP](https://github.com/cyscott/mdeck-sdk/archive/refs/heads/main.zip). Run commands from the SDK root. The CLI, MCP server and libraries install together from this checkout.

```sh
git clone https://github.com/cyscott/mdeck-sdk.git
cd mdeck-sdk
npm ci
npm run dev
```

Open the local URL Vite prints. **Orbit Tag** starts immediately. Collect ten stars: steer around the circle, change radius with up/down, and hold Space to dash. The workbench can pause, resume, restart, eject, switch CRT/HD presentation, unlock or mute audio, and inspect the current save. Its performance bar reports frame time, triangles, calls, estimated texture memory, and GPU object counts.

| Cartridge | Launch instead | Exercise |
| --- | --- | --- |
| [Orbit Tag](./templates/minimal-2d/game.ts) | `npm run dev -w templates/minimal-2d` | Canvas 2D, timed objective, MCard record |
| [Signal Garden](./templates/link-coop/game.ts) | `npm run dev -w templates/link-coop` | Light six flowers solo or with up to three teammates via MD-Link |
| [Sunset Circuit](./templates/velocity-racer/game.ts) | `npm run dev -w templates/velocity-racer` | Accelerate with ↑, steer, drift with Shift, boost with Space, change views with C |
| [Ring Rush](./templates/horizon-flight/game.ts) | `npm run dev -w templates/horizon-flight` | Fly through the gold rings, roll with Shift, boost with Space |
| [Night Relay](./templates/stage-3d/game.ts) | `npm run dev -w templates/stage-3d` | Walk to the beacon, then choose a reply with Space or Shift |

**MD-PAD 01:** WASD / arrows = directions; Space / Enter = A; Shift = B; C = camera; X = D; Esc / M = system menu. Standard gamepads and on-screen controls feed the same input snapshot. The stick deadzone is radial (0.13). Menu and camera events fire once per press.

## 02 / Choose a development path

- **Option A — Paste a prompt into any AI.** Start with the [agent prompt](./docs/AGENT-STARTER-PROMPT.md) and [machine-readable guide](./docs/LLMS.txt). Supply an original game idea, the starter you want, and a measurable first objective. Run the result locally.
- **Option B — Connect MCP and the CLI.** Follow the [MCP guide](./docs/MD01-DOC-11-mcp-ai-development.md) to expose the local manuals and tools to an editor. For a terminal-only workflow, use the same CLI directly. No AI integration is required.
- **Option C — Install Makebelieve.** Follow the [Makebelieve workflow](./docs/MD01-DOC-13-makebelieve-workflow.md), then check the exported cartridge against the same hardware limits and release checklist.

### Build your own game

Stop the preview with Ctrl+C. From the SDK root, create a project next to the templates. It uses the SDK's installed dependencies.

```sh
npx mdeck init my-game --template minimal-2d
npx vite my-game
```

Edit `my-game/game.ts` and `my-game/cover.svg`. Give your game a unique ID, release ID, title and creator in `my-game/cartridge.json`. To build and play the cartridge, run these commands in another terminal from the SDK root.

```sh
npm run cartridge -- my-game out/my-game.mcart
npx mdeck run out/my-game.mcart --watch
```

Run the cartridge command again after edits. You can also drag the archive onto [the web console](https://mdeck.games/play). The included build script bundles the entry module, its imports and the cover. For separate asset files, follow the [packaging guide](./docs/MD01-DOC-10-cartridge-packaging-cli.md).

### Connect Codex (optional)

With Node.js 24+ and Codex CLI, run this from any folder. The [standalone MCP release](https://github.com/cyscott/mdeck-sdk/releases/tag/mcp-v0.2.0) includes the manuals and templates. Start a new Codex session after registering the server.

```sh
codex mcp add mdeck -- npx -y https://github.com/cyscott/mdeck-sdk/releases/download/mcp-v0.2.0/mdeck-mcp-0.2.0.tgz
codex mcp list
```

Ask Codex to use `scaffold_game` in a new folder, run `npm install` and `npm run build` inside that folder, and play `game.mcart` with `mdeck_run_cartridge`. See the [standalone guide](./packages/mcp/README.md) for setup details. The [source checkout instructions](./docs/MD01-DOC-11-mcp-ai-development.md) are useful for editing the server itself.

You can also paste the [starter prompt](https://raw.githubusercontent.com/cyscott/mdeck-sdk/main/docs/AGENT-STARTER-PROMPT.md) into a coding assistant and add your game idea. See [MCP setup](./docs/MD01-DOC-11-mcp-ai-development.md) for other clients.

### Optional multiplayer

Use `npx mdeck init my-team --template link-coop` to scaffold your own copy. Try the workspace version with `npm run build -w templates/link-coop` then `node packages/cli/bin/mdeck.mjs run templates/link-coop/stage`. Create a room and confirm the invite in another tab. The relay is local. Only the trusted console connects; the cartridge uses `host.net`. See [MD-Link](./docs/MD01-DOC-09-md-link-multiplayer.md) for `interpolatePose`, opt-in metadata and offline QA.

## 03 / Library map

| Package | Purpose |
| --- | --- |
| [@mdeck/hal](./packages/hal/src/index.ts) | Hardware constants, diagnostic catalog, lifecycle types, MD-PAD, MCard, watchdog and browser host |
| [@mdeck/audio](./packages/audio/src/index.ts) | Procedural voices, FM, noise, sequencer, car and jet motors, hardware foley |
| [@mdeck/stage](./packages/stage/src/index.ts) | Three.js renderer, GLB loading, geometry audit, ocean and sky shaders, HUD, triggers and dialogue |
| [@mdeck/velocity](./packages/velocity/src/index.ts) | Metre-based road spline, drift and boost physics, chase camera |
| [@mdeck/horizon](./packages/horizon/src/index.ts) | Flight controls, swept gate intersections, collectible and current volumes |
| [@mdeck/validator](./packages/validator/) | Manifest, asset, integrity, budget and sandbox checks |
| [@mdeck/cli](./packages/cli/) | Scaffold, inspect, validate and pack cartridges |
| [@mdeck/mcp](./packages/mcp/) | Local tools and manuals for MCP clients |

The libraries export compiled ESM and TypeScript declarations. Use npm workspaces and a TypeScript-aware bundler for games. Node 24 runs the source tests directly; build the libraries before running CLI integration tests. The 3D packages share a single `three` peer; the HAL and audio library do not require WebGL.

## 04 / Cartridge interface

`game.ts` exports a factory, not a running singleton. `index.html` is the **development host**, not game code. Its boot sequence is:

```ts
import { mountDevHarness } from '@mdeck/hal'
import createGame from './game.ts'

const kit = mountDevHarness(document.querySelector('#kit')!, createGame, {
  cartridge: { id: 'my-game', title: 'My Game', saveSchema: 1 },
})
// Call kit.dispose() when the host page or component is removed.
```

1. In `mount(canvas, hud, host)`, use only the assigned surfaces and ports. The workbench runs trusted local code; it is **not** an isolation sandbox.
2. Advance simulation in `update(dt, input)`, draw in `render()`, and handle `resize` and `setCRTFilter`. Return `stage.getRenderStats()` from the optional game hook of the same name for live 3D counters.
3. Freeze simulation on pause. Forward `setPaused` and `setMuted` separately to `SoundEngine`. Never close the host's shared `AudioContext`.
4. Save through `host.save`. `createTypedMCard` counts the complete UTF-8 JSON envelope, validates loads and can migrate older data. A failed size check leaves the previous record untouched.
5. On `dispose()`, abort outstanding loads and remove HUD elements, audio nodes and GPU resources. Restart creates a fresh instance.

## 05 / MD–01 silicon limits

| Device | Contract |
| --- | --- |
| Display | 640 × 480 CRT (4:3); optional HD viewport |
| Timing | 60 FPS target, 30 FPS sustained floor, 0.05 s maximum simulation delta |
| Geometry | 100,000 triangles/frame target; 150,000 hard ceiling |
| Textures | 512 px recommended edge; 1,024 px maximum edge |
| MCart | 32 MiB compressed; at most 256 assets, 16 MiB per asset |
| Resident assets | 128 MiB maximum; count decoded textures and mipmaps |
| MCard | 256 KiB (262,144 bytes) per save, measured as UTF-8 |
| Paths | Relative, canonical, at most 128 characters |

[The silicon catalog](./packages/hal/src/limits.ts) defines `MD01_LIMITS`, `MD01_ERROR_CODES` (`E-01`–`E-14`), `MD01_TRC_RULES` (`TRC-001`–`TRC-024`) and the RGBA8 mip estimator. Use `auditSceneGeometry` for whole-scene estimates and the watchdog for rendered frames. Neither is a substitute for testing actual memory use, input, or disposal on device.

## 06 / Test and package

Install Chromium for the browser tests. Run these commands from the SDK root after building your cartridge.

```sh
npx playwright install chromium
npm run check
npx mdeck validate out/my-game.mcart
npx mdeck qa out/my-game.mcart
npx mdeck publish-check out/my-game.mcart
```

Local QA exercises boot, directional and action inputs, pause and resume. It records screenshots and an FPS sample in `qa-output/`. Check that the controls actually affect gameplay, then test saves, mute and restart. Only [Creator Studio](https://mdeck.games/studio) or an authorized publish command can submit a release for hosted review.

**16-volume binder · selected manuals:** [Quickstart](./docs/MD01-DOC-02-quickstart-build-paths.md) · [HAL](./docs/MD01-DOC-03-core-hal-reference.md) · [Graphics](./docs/MD01-DOC-04-graphics-crt-pipeline.md) · [Engines](./docs/MD01-DOC-05-official-engines.md) · [Input](./docs/MD01-DOC-06-controller-input.md) · [Audio](./docs/MD01-DOC-07-audio-spu.md) · [MCard](./docs/MD01-DOC-08-mcard-saves.md) · [MD-Link](./docs/MD01-DOC-09-md-link-multiplayer.md) · [Packaging](./docs/MD01-DOC-10-cartridge-packaging-cli.md) · [Technical requirements](./docs/MD01-TRC-01-technical-requirements-checklist.md)
