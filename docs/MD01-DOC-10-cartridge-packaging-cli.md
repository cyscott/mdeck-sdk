---
docId: MD01-DOC-10
slug: packaging
section: Tooling & AI Workflow
order: 12
title: Cartridge Packaging (.mcart) & CLI
summary: Stage a self-contained build, generate the Format 1 release manifest, and validate the exact bytes delivered to the player.
---

## 1. Media layout

**MD-01 · SDK 0.2.0.** A `.mcart` is a ZIP-format release with a root manifest. The packer snapshots files; it is not a TypeScript compiler or dependency resolver. Compile and bundle the playable entry before packing. Do not point the packer at the root of a working repository.

```text
 source + art -> build -> stage/                -> release.mcart
                          |-- cartridge.json       |-- manifest.json (generated)
                          |-- index.html           |-- cartridge.json
                          |-- game.js              |-- index.html
                          +-- cover.png            |-- game.js
                                                   +-- cover.png
```

The directory name `stage` is arbitrary. Include runtime files only. Use a packaged external script such as `<script src="game.js"></script>` when building a classic browser bundle. No inline JavaScript, runtime compiler, external CDN or remote font. A development server working with unrestricted network access is not a sandbox test.

## 2. Authoring descriptor: `cartridge.json`

Use UTF-8 JSON at the staging root. SDK templates use Format 2 authoring metadata; the packer writes a separate Format 1 release manifest. Replace the example identity and creator. Preserve `gameId` across updates and change `releaseId` for a new release. This example uses an HTML entry; the [quickstart](https://mdeck.games/docs) instead stages a factory module.

```json
{
  "format": 2,
  "gameId": "harbour-run",
  "releaseId": "harbour-run-r1",
  "version": "1.0.0",
  "title": "Harbour Run",
  "creator": "Breakwater Studio",
  "sdk": { "min": "0.2.0", "maxExclusive": "0.3.0" },
  "entry": "index.html",
  "assets": [],
  "artwork": "cover.png",
  "controls": ["Arrows or pad: steer", "A: boost"],
  "shell": "atomic-violet",
  "saveSchema": 1,
  "saveBytes": 4096
}
```

| Authoring field | Format and release treatment |
| --- | --- |
| `gameId`, `title` | Nonblank strings. Prefer a lowercase hyphenated game slug. The development alias `id` takes precedence if present; do not supply conflicting IDs. |
| `format`, `assets` | Format 2 templates start with an empty asset array. Declared asset digests, if supplied, must match the actual files. The packer generates the final inventory. |
| `version`, `releaseId`, `creator` | Semantic game version, distinct release ID and display name. Explicit values avoid generated identifiers. |
| `sdk` | `[min, maxExclusive)` SemVer interval. `0.2.0` is inside the example; `0.3.0` is not. A development `sdkRequired` version string is also accepted. |
| `entry`, `artwork` | Exact case-sensitive paths to real packaged files. `index.html` is the default entry. The packer recognizes `coverArtUrl` or `cover` as artwork alternatives; use local paths. |
| `controls`, `shell` | Array of nonblank strings and a nonblank shell string. Alternatives: `controlsSummary`, `shellHex`. |
| `saveSchema`, `saveBytes` | Nonnegative safe integers. Schema defaults to 1. `saveBytes` is an optional validator extension to the template descriptor. It declares the worst serialized UTF-8 size for preflight; it does not reserve space. |

Do not insert fake digest placeholders. The release `manifest.json` has `format: 1`, `gameId`, `releaseId`, `version`, `title`, `creator`, `sdk`, `entry`, `artwork`, `controls`, `shell`, `saveSchema` and `assets`. Each asset has a relative `path`, exact `bytes` and a 64-hex-digit `sha256`. Every file except `manifest.json` itself is listed, including `cartridge.json` when shipped. The **archive** SHA-256 is a separate digest computed after compression.

### Optional multiplayer capability

Merge this member into the descriptor for [MD-Link](https://mdeck.games/docs/multiplayer):

```json
{ "multiplayer": { "maxPlayers": 4, "mode": "coop" } }
```

Use exactly `maxPlayers` (integer 2–8 including self) and `mode` (`coop`, `versus`, `party` or `mixed`). Use a lowercase alphanumeric game slug with single hyphen separators, at most 45 characters. `local-` plus 16 hex digits is reserved. Format 2 → Format 1 generation preserves the block and removes stale capability on repack if you remove it from source. Mismatched descriptors are invalid. Omission keeps legacy cartridges solo.

## 3. Build commands

Use Node.js 24+ and npm. For projects created by the [npm MCP server](https://mdeck.games/docs/mcp), keep the supplied vendor folder and run `npm install` followed by `npm run build` inside the project. This writes `game.mcart`.

For the CLI, clone the [public SDK](https://github.com/cyscott/mdeck-sdk) and run the following in a terminal.

```sh
git clone https://github.com/cyscott/mdeck-sdk.git
cd mdeck-sdk
npm ci
npx mdeck init harbour-run --template minimal-2d
npm run cartridge -- harbour-run out/harbour-run.mcart
npx mdeck validate out/harbour-run.mcart
```

The remaining examples use `mdeck` as shorthand for `npx mdeck` from the installed SDK root. For a custom stage, run the following from its parent directory. Skip optimization if you have no raw assets.

```sh
mdeck limits
mdeck optimize ./assets-raw --out ./stage/assets --profile stage
mdeck validate ./stage --json
mdeck inspect ./stage
mdeck manifest ./stage
mdeck pack ./stage --out ./out/harbour-run.mcart
mdeck validate ./out/harbour-run.mcart
mdeck publish-check ./out/harbour-run.mcart
```

`optimize` runs locally with zero network calls to resize oversized loose/GLB textures and decimate high-poly GLB meshes (see [Asset Pipeline & Optimization](https://mdeck.games/docs/assets)). `validate --json` emits a machine-readable report. A rejected validation exits with status 1. `inspect` reports per-file digests, decoded textures and the largest files. `manifest` prints JSON; `--write` also writes it into the directory. Prefer generating the release manifest at pack time to avoid stale digests. Without `--out`, pack uses the input directory basename plus `.mcart` in the current directory. `publish-check` is local, not an upload.

Validate the resulting `.mcart` as well as the directory. Do not mistake an old output file for a new success. Save the exact output path, bytes and SHA-256 for the release record. The same operations are available to build scripts through `@mdeck/validator/node`:

```ts
import { validateDirectory, packMcart } from '@mdeck/validator/node'

const source = await validateDirectory('./stage')
if (!source.passed) throw new Error(JSON.stringify(source.errors))
const result = await packMcart('./stage', './out/harbour-run.mcart')
const sealed = await validateDirectory(result.outPath)
if (!sealed.passed) throw new Error(JSON.stringify(sealed.errors))
console.log(result.bytes, result.sha256, sealed.metrics.residentEstimateBytes)
```

### Play locally before release

```sh
mdeck run ./out/my-game.mcart --watch
# Or test a staged build without opening the browser automatically:
mdeck play ./stage --no-open --port 4010
```

`run` (alias `play`) validates the snapshot before opening the MD-01 Devkit on `127.0.0.1`. The port is automatic unless specified. Use a fixed port across sessions to keep the same browser origin for MCard saves. Press Ctrl+C to stop. In the [starter ZIP](https://mdeck.games/mdeck-starter.zip), use `npm run play -- --watch` and repack in another terminal.

Every launch, Reboot, Reload and watched rebuild plays the **forced 3.4-second MD-01 boot sequence** before the game runs. Click or press a key for audio if prompted. Use WASD/arrows, Space/Enter, Shift, C, X and Esc/M, or a gamepad or the on-screen controls. Inspect Saves shows the current game and schema's UTF-8 data. Test CRT and HD, pause, mute and restore.

`--watch` revalidates changes; it does not compile a project. The devkit accepts a self-contained JS entry or an erasable TypeScript entry for local testing only. Bundle dependencies and ship JavaScript. The guest runs with `sandbox="allow-scripts"` and `connect-src 'none'`; relative asset requests resolve from the verified files, not the network. On rejection, read the E-codes and fixes. `--allow-fault` opens the CRT fault display **without** running rejected code. A broken watched build also faults until repaired.

For an assistant, use [MCP](https://mdeck.games/docs/mcp) `mdeck_run_cartridge` with `path`, then `mdeck_stop_cartridge` with the returned `url`.

### Test the room transport

`mdeck run game.mcart` serves the trusted console and a loopback relay together. Create a room, open the invite with `?room=CODE` in another tab and confirm the join. Neither tab needs an internet connection. A watched replacement tears down the old session. For an intentional remote test only, `mdeck run game.mcart --net wss://api.scenedepot.com` scopes rooms to the archive digest. Both players need identical bytes. Do not ship the relay, CLI or preview in the archive.

## 4. Snapshot and integrity rules

1. Use NFC-normalized relative paths of at most 128 characters. Prefer lowercase ASCII letters, digits, underscores and hyphens with simple extensions. No empty segments, traversal, backslashes, drive prefixes, query strings, fragments, symlinks or case-only duplicates. `art/gate.png` is portable; `../art/gate.png` is not.
2. Inspect all files, not just referenced assets. The Node snapshot skips `.git`, `node_modules`, `.DS_Store` and prior `.mcart` files. It is not a general secret filter. Never stage credentials, private notes or editor caches.
3. The validator counts descriptors as files. Leave a slot for a newly generated manifest: at most 255 other files fit under the 256-file ceiling. Each uncompressed file must fit 16 MiB. The resident estimate adds raw file sizes and decoded mipmapped images, including GLB images.
4. Examine `metrics.compressedEstimated`. A raw estimate uses uncompressed bytes, not measured ZIP size. Keep the directory within that preflight estimate. The sealed archive must fit 32 MiB including directory overhead. A hard-limit violation will not pack or boot.
5. The packer uses a stable path order, normalized ZIP timestamps and compression only when smaller. Rebuild twice with the same inputs and toolchain. Compare archive SHA-256 values. Any change in the payload requires fresh digests and a new validation run.

## 5. Sideload or publish the same archive

Open [the 3D MDeck 01 console](https://mdeck.games/play) and drag and drop the actual `.mcart` onto it. Do not drop a source folder or the starter ZIP. Sideloading tests your local bytes without publishing a listing. If the console rejects the file, check its fault code against the sealed archive, not just the staging directory. Test input, pause, mute, CRT, saves, restart and eject.

For distribution, [sign in](https://mdeck.games/login) and open [Creator Studio](https://mdeck.games/studio). Select your title or create a new Game Box, set the artwork and translucent physical cartridge color, and upload the tested version. For each update preserve `gameId`, bump `version` and assign a fresh `releaseId`. Track release status, downloads and plays in Studio.

With a publishing-enabled CLI, check `mdeck --help` for the available commands and required submission options. Use the same archive throughout:

```sh
mdeck login
mdeck whoami
mdeck qa ./out/harbour-run.mcart
```

Verify the account, inspect any findings, and review rating, rights and terms yourself. Only then submit and list your games:

```sh
mdeck publish ./out/harbour-run.mcart
mdeck games
```

`mdeck publish-check` remains a local preflight. Neither it nor a QA request is publication. If your CLI only lists local commands, use Studio for submission. All paths, including [MCP](https://mdeck.games/docs/mcp) and [Makebelieve](https://mdeck.games/docs/makebelieve), require the [MDeck Seal of Quality](https://mdeck.games/docs/publishing#mdeck-seal-of-quality): static TRC and silicon limits, automated headless playtest, then multimodal content safety.

## 6. Fault isolation

| Diagnostic | Next check |
| --- | --- |
| E-04 on `scene.glb#images[2]` | Replace image index 2 inside the model and export again. An edge over 512 but at most 1024 is a recommendation warning, not a hard rejection. |
| E-07 or E-08 in a generated script | Identify the dependency or build setting that introduced network or dynamic execution. Rebuild without it. |
| E-09, E-10 or E-11 | Parse the descriptor, test the half-open SDK range, then check entry and cover paths against the staged tree. |
| E-12 | A declared length, digest or inventory no longer matches. Recover trusted inputs and regenerate from a clean staging directory. |
| E-13 | Check every segment, including generated file names and duplicate case variants. |
| E-14 | Read the full diagnostic. Inspect media validity and GLB triangle totals as well as active policy or hash blocks. |

See [hardware limits](https://mdeck.games/docs/hardware), [the complete checklist](https://mdeck.games/docs/trc), [MCP validation](https://mdeck.games/docs/mcp) and [publishing](https://mdeck.games/docs/publishing). Packing never substitutes for a release submission.
