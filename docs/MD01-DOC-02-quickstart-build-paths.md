---
docId: MD01-DOC-02
slug: ""
section: Getting Started
order: 1
title: Quickstart & Three Ways to Build
summary: Build a playable MD-01 game with a prompt, MCP and CLI, optional Makebelieve Studio, or your own engine.
---

## 1. Choose your starting point

**MDECK 01 (MD-01) · SDK 0.2.0 · [mdeck.games](https://mdeck.games)**

All three paths use the same [MIT SDK](https://github.com/cyscott/mdeck-sdk), game interface, hardware limits and `.mcart` format. No proprietary editor is required. Choose by how you want to work, not by the game you intend to ship.

| Path | Start here | First result |
| --- | --- | --- |
| A — Paste a Prompt into Any AI | [Copy the starter prompt](https://raw.githubusercontent.com/cyscott/mdeck-sdk/main/docs/AGENT-STARTER-PROMPT.md) | Source files for a playable round |
| B — Connect the MDeck MCP Server & CLI | [Set up local tools](https://mdeck.games/docs/mcp) | An assistant that can read source contracts and validate real files |
| C — Install Makebelieve | [Open the optional studio guide](https://mdeck.games/docs/makebelieve) | A visual scene and art export for the same cartridge |

```text
 A: prompt --------+
 B: MCP + CLI -----+-> game factory -> trusted preview -> staged build
 C: visual studio -+                                         |
 raw code ---------+                              inspect + validate
                                                             |
                                                    .mcart -> QA
```

### Option A — Paste a Prompt into Any AI

Paste [AGENT-STARTER-PROMPT.md](https://raw.githubusercontent.com/cyscott/mdeck-sdk/main/docs/AGENT-STARTER-PROMPT.md) into ChatGPT, Claude, Codex, Antigravity, Cursor or Freehand. Replace the first line of the brief with your idea. An agent with web access can start at [llms.txt](https://mdeck.games/llms.txt). The full prompt includes the TypeScript contract for assistants without browsing. No Makebelieve, MCP or proprietary IDE is needed.

```text
Make a 45-second ferry run. Visit five numbered buoys in order.
Steer with arrows or the stick. A dashes. Show the next buoy even
in monochrome. Save the fastest clear. Include a one-button retry.
```

With a chat-only assistant, save each returned file under its specified name. Ask for commands and actual measurements separately. A generated report is not a validation result.

### Option B — Connect the MDeck MCP Server & CLI

Register `@mdeck/mcp` (`mdeck-mcp`) in your coding assistant. Use `@mdeck/cli` (`mdeck init`, `mdeck validate`, `mdeck inspect`, `mdeck pack`) from the same SDK. Have the agent read the `hal` contract before coding and call `validate_project` on the real staging directory. See [MCP setup](https://mdeck.games/docs/mcp).

### Option C — Install Makebelieve

[Makebelieve](https://makebelieve.land) is an optional visual studio for AI-assisted art, scene iteration and cartridge export. Bring the exported files through the same [validation steps](https://mdeck.games/docs/packaging). You can move to a code editor at any time.

### Raw Code / Bring Your Own Engine

Write Canvas 2D, WebGL 2, Three.js or Pixi code directly, or compile Rust/C++ to WebAssembly. A small TypeScript adapter must implement `MDeckGameInstance` and respect the [Core HAL](https://mdeck.games/docs/hal). Use [Velocity, Horizon or Stage](https://mdeck.games/docs/engines) for components you do not want to implement yourself.

## 2. Boot a known-good sample

Use Node.js 24 or newer, npm and a browser. For a standalone workbench, unzip the [offline starter](https://mdeck.games/mdeck-starter.zip), run `npm install` once and `npm run dev`. It includes prebuilt engines and a separate version of Orbit Tag where you chase a moving signal. `npm run pack` builds `game.mcart` for drag-and-drop into the [3D console](https://mdeck.games/play).

For the source templates, `npm install` also builds the SDK workspace. Run `npm run build` again after editing the libraries:

```sh
git clone https://github.com/cyscott/mdeck-sdk.git
cd mdeck-sdk
npm install
npm run dev -w templates/minimal-2d
```

Open the URL printed by Vite. In **Orbit Tag**, use left/right to orbit, up/down to change radius, and A or Space to dash. Collect ten stars. Restart and confirm the best time survives. Switch CRT mode and pause during motion. A new project should pass these lifecycle checks before you add final art.

For a separate copy, stop the preview and run the following from the SDK root. Use a new or empty destination. In the commands below `mdeck` means the installed CLI; in a checkout substitute `node packages/cli/bin/mdeck.mjs`.

```sh
node packages/cli/bin/mdeck.mjs limits
node packages/cli/bin/mdeck.mjs init my-game --template minimal-2d
```

Edit `my-game/game.ts`. Preserve `createGame` and its default export. Set `gameId`, title, creator and a distinct `releaseId` in `cartridge.json`; do not reuse the sample identity for a public release. For example, a movement rule inside the factory can be as small as:

```ts
import type { MDeckInputState } from '@mdeck/hal'
function advance(x: number, dt: number, input: Readonly<MDeckInputState>) {
  const speed = input.boost ? 320 : 180
  return Math.max(8, Math.min(632, x + input.steer * speed * dt))
}
```

Call this from `update`, not `render`. Full steering without boost advances 180 logical pixels per simulated second. The host supplies `dt` in seconds, clamped to 0.05. See [input](https://mdeck.games/docs/input), [sound](https://mdeck.games/docs/audio) and [saves](https://mdeck.games/docs/mcard).

### Try two players on one machine

Choose `mdeck init my-team --template link-coop` for a new project. To try the installed **Signal Garden** sample directly, run from the SDK root:

```sh
npm run build -w templates/link-coop
node packages/cli/bin/mdeck.mjs run templates/link-coop/stage
```

Light the six flowers solo. Then create a room in the devkit, open Copy Invite in a second tab and confirm **JOIN ROOM**. Each player controls one ring. The default relay runs locally. See [MD-Link](https://mdeck.games/docs/multiplayer) for the manifest, limits and archive test. The other four templates remain solo until you opt in.

## 3. Produce a first test cartridge

The minimal sample has only type imports and draws procedurally. For this sample alone, Node's built-in TypeScript stripper can produce a JavaScript factory module. Run from the SDK root in a POSIX shell, with a fresh `stage` directory. This is not a bundler for runtime dependencies or the 3D templates.

```sh
node --input-type=module <<'JS'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
const meta = JSON.parse(readFileSync('my-game/cartridge.json', 'utf8'))
const code = stripTypeScriptTypes(readFileSync('my-game/game.ts', 'utf8'))
mkdirSync('stage')
writeFileSync('stage/game.js', code)
copyFileSync('my-game/cover.svg', 'stage/cover.svg')
writeFileSync('stage/cartridge.json', JSON.stringify({ ...meta, entry: 'game.js' }))
JS
node packages/cli/bin/mdeck.mjs validate ./stage
node packages/cli/bin/mdeck.mjs inspect ./stage
node packages/cli/bin/mdeck.mjs pack ./stage --out ./out/my-game.mcart
node packages/cli/bin/mdeck.mjs validate ./out/my-game.mcart
```

Expect a passing static report, per-file byte counts and an archive SHA-256. The preview's `index.html` is a development harness, not part of this factory-module test. Rebuild a clean stage after every change. For games importing runtime libraries, bundle those libraries with the entry instead. See [cartridge layout and CLI](https://mdeck.games/docs/packaging).

## 4. Release gate

Design at **640 × 480** first. Target **60 fps**, at least 30 fps. Hard cartridge violations will **not pack or boot**. In particular, size after compression (32 MiB), resident assets after texture decoding (128 MiB), single-file size (16 MiB), total count (256) and texture edges (1024 px) are independent tests. A save is limited to 256 KiB of UTF-8 per game and schema. No external network or host DOM access is permitted.

Inspect [hardware and faults](https://mdeck.games/docs/hardware), measure the busiest [graphics frame](https://mdeck.games/docs/graphics), then complete the [24-row TRC](https://mdeck.games/docs/trc). A `.mcart` on disk has not been published. Review [ratings, rights and sandboxing](https://mdeck.games/docs/publishing) before submission.
