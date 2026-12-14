---
docId: MD01-DOC-11
slug: mcp
section: Tooling & AI Workflow
order: 14
title: MCP Server & AI-Assisted Development
summary: Connect a local coding assistant to the SDK contracts, inspect actual assets, and distinguish estimates from on-disk TRC results.
---

## 1. Option B — Connect the MDeck MCP Server & CLI

The [MDeck MCP server on npm](https://www.npmjs.com/package/@mdeck/mcp) gives an assistant 19 tools, 16 technical manuals and five templates over standard input and output. Use Node.js 24+ and npm. The first launch downloads dependencies. You can build and play locally without a checkout or an MDeck account.

```text
 assistant -> MCP client -> mdeck-mcp -> installed SDK source and manuals
                 stdio          |
                                +-> validator <- staged files or .mcart
                                      ^
 developer terminal -> mdeck ----------+
```

## 2. Connect a client

### Codex

Run the following in a terminal, then start a new Codex session.

```sh
codex mcp add mdeck -- npx -y @mdeck/mcp
codex mcp list
```

If you already registered the ZIP starter or another server as `mdeck`, check its path with `codex mcp get mdeck`. To switch, remove that registration with `codex mcp remove mdeck` before adding the npm server.

### Other clients

For clients that read `mcpServers`, merge this entry with your existing configuration and restart the client.

```json
{
  "mcpServers": {
    "mdeck": {
      "command": "npx",
      "args": ["-y", "@mdeck/mcp"]
    }
  }
}
```

### First game

Ask your assistant to do the following.

```text
Use list_docs, then scaffold_game with template minimal-2d in a new folder.
Keep vendor/ and run npm install and npm run build inside that folder.
Pass the absolute path of game.mcart to validate_project as projectDir
and to mdeck_run_cartridge as path. Keep the game local.
```

Run `npm run dev` inside the game folder for a live preview. Rebuild with `npm run build` after edits. For optional headless QA, install Chromium with `npx -y playwright@1.66.0 install chromium` for MCP 0.2.0. Pass the archive as `mcart` to `mdeck_run_quality_check`.

The command-line tools are available separately in the [public SDK](https://github.com/cyscott/mdeck-sdk). Follow the [CLI quickstart](https://mdeck.games/docs/packaging) to build from source. To develop the MCP server from that checkout, use `npm ci` and run `node packages/mcp/bin/mdeck-mcp.mjs` from the SDK root with a stdio client.

## 3. Tool register

Pass absolute paths on the **server's** filesystem. A chat upload is not a server-side directory. Check permissions before giving an assistant access to the workspace. Limit access to a disposable project or clean staging tree. Review any tool call that writes files.

| Tool | Arguments | Result or side effect |
| --- | --- | --- |
| `list_docs` | `{}` | Installed IDs, slugs, titles and resource URIs. |
| `read_doc` | `{"slug":"llms"}` or `{"docId":"MD01-TRC-01"}` | Manual text. Start with `llms` for a compact cheat-sheet; fetch deeper volumes (`craft`, `assets`, `hal`, `trc`) on demand. |
| `read_contract` | `{"name":"hal"}` | Actual installed source. Other names: `limits`, `input`, `mcard`, `net`, `audio`, `stage`, `velocity`, `horizon`, `manifest`, `starter`. |
| `check_budget` | Integer byte counts and optional texture dimensions | Estimates E-01 through E-06. Omitted counters default to zero; no file scan. |
| `scaffold_game` | `targetDir`, `template`; optional `title`, `id` | Writes a new project into an absent or empty directory. |
| `optimize_assets` | `path` or `projectDir`; optional `out`, `profile` (`stage`/`hero`/`prop`), `maxTexturePx`, `maxTriangles`, `maxTotalTriangles`, `dryRun` | Locally resizes loose/GLB textures (`<=512px` default) and decimates high-poly GLBs to MD-01 budgets with zero AI tokens or network calls. See [Asset Pipeline](https://mdeck.games/docs/assets). |
| `inspect_assets` | `projectDir` | Byte counts, hashes, image dimensions, decoded texture estimates and GLB triangles. |
| `validate_project` | `projectDir` | Static TRC report from actual files, including failures and fixes. |
| `generate_manifest` | `projectDir`, optional `write` | Format 1 release data. `write: true` updates `manifest.json`. |
| `mdeck_run_cartridge` | Required `path` to a stage or `.mcart`; optional integer `port`, booleans `open`, `watch` | Validate and launch a loopback devkit. Returns `url`, `bootSequenceForced`, cartridge identity and SHA-256, validation metrics, watch state and message. |
| `mdeck_stop_cartridge` | Optional `url` | Stop that devkit, or omit the URL to close all devkits for this session. |
| `preflight_publish` | `projectDir` | Local release readiness check; no upload. |

Valid template names: `minimal-2d`, `velocity-racer`, `horizon-flight`, `stage-3d`, `link-coop`. Use the project build command above or [CLI pack](https://mdeck.games/docs/packaging) for a custom stage. A proposed tool call is not evidence of execution.

### Play the local build

Call `mdeck_run_cartridge` with `{"path":"/absolute/path/my-game/game.mcart"}`. The browser opens automatically and watches for repacks by default, equivalent to `mdeck run ./out/my-game.mcart --watch`. Use `open: false` in headless sessions or `watch: false` for one build. Port `0` selects a free loopback port. Every successful launch and reload plays the forced 3.4-second MD-01 boot sequence. A rejection reports the validator's codes and fixes; it never runs the broken build.

Keep the stdio session open while testing. Pass the exact returned URL to `mdeck_stop_cartridge`, for example `{"url":"http://127.0.0.1:54321"}`. Closing the client also closes its servers. This interactive devkit does not replace automated QA or publish anything.

### Inspect MD-Link

Call `read_doc({ slug: "multiplayer" })` for [MD01-DOC-09](https://mdeck.games/docs/multiplayer), then `read_contract({ name: "net" })` or read `mdeck://contracts/net` for the exact installed types. Use `scaffold_game` with `template: "link-coop"`, build the factory and pass its staged directory or packed archive to `mdeck_run_cartridge`.

The runner returns `multiplayer: { available: false }` or capability metadata like the following. This is a launch-time description, not live membership. MCP offers only the local loopback relay. A player still creates or confirms a room in the returned URL.

```json
{ "multiplayer": { "available": true, "mode": "coop", "maxPlayers": 4, "transport": "loopback" } }
```

### Creator tools

Check `tools/list` for these tools and their input schemas on a publishing-enabled SDK server. The standalone starter's `mcp.mjs` exposes four read-only checks plus `run_cartridge` and `stop_cartridge` for builds inside the kit, not these account operations. Keep tokens out of prompts, project files and cartridges.

| Tool | Use |
| --- | --- |
| `mdeck_auth_status` | Check which creator account is active before taking action (points MCP clients to `mdeck_login_url` when signed out). |
| `mdeck_login_url` | Get the login URL; the creator signs in in their own browser. |
| `mdeck_run_quality_check` | Request verification of the intended build and review the returned findings. |
| `mdeck_publish_game` | Use `dryRun: true` to check metadata locally. Omit it only to submit an approved release. |
| `mdeck_update_game_metadata` | Change the selected listing's metadata after showing the creator the proposed edits. |
| `mdeck_list_my_games` | Find the account's games and confirm the target identity. |
| `mdeck_get_game_analytics` | Read play and download analytics for the selected game. |

First run `validate_project` on the `.mcart`. Have the creator drag it onto the [3D console](https://mdeck.games/play). Before requesting any remote check or upload, confirm the destination, account, version, release ID and digest with them. Report each [Seal of Quality](https://mdeck.games/docs/publishing#mdeck-seal-of-quality) stage separately: static TRC, headless gameplay and content safety. A missing or pending result is not a pass. Never infer permission to publish from permission to test. See [CLI equivalents](https://mdeck.games/docs/packaging) or use [Studio](https://mdeck.games/studio).

## 4. Commissioning tests

First, send these arguments to `check_budget`. Use bytes, not decimal megabytes.

```json
{
  "compressedBytes": 12000000,
  "uncompressedBytes": 18000000,
  "assetCount": 32,
  "largestAssetBytes": 5000000,
  "saveBytes": 2048,
  "textures": [{ "width": 2048, "height": 2048, "count": 1 }]
}
```

Expect E-04. Changing both dimensions to 512 removes that fault in the estimate; it does not change any image on disk. Ask the assistant to run a second test against the actual export:

```text
Read the hal and manifest contracts, then MD01-TRC-01. Do not edit files yet.
Run inspect_assets and validate_project with projectDir set to my absolute
staging path. Report status, errors versus warnings, bytes and the largest
mip chains. For each failure give its path, measured value, limit and fix.
Ask before changing art or identity. After approved repairs, rebuild and
repeat. Run preflight_publish, then list the manual checks still outstanding.
```

The following is the equivalent report gate for local TypeScript automation, not cartridge code:

```ts
import type { ValidationReport } from '@mdeck/validator'
function requirePass(report: ValidationReport) {
  if (!report.passed) {
    throw new Error(report.errors.map(e => `${e.code} ${e.path ?? ''}: ${e.fix}`).join('\n'))
  }
  return report.warnings
}
```

## 5. Fault isolation

| Symptom | Check |
| --- | --- |
| Server not found | Resolve the Node executable and server entry in the client's environment, then reconnect. |
| Unknown argument or tool | Inspect `tools/list`; use the SDK server, not a legacy sample server. |
| No project files | Confirm `projectDir` points at the staged root containing the descriptor. |
| Green estimate, rejected build | Inspect decoded images, embedded GLB images, generated scripts and actual file counts. |
| Static pass, slow game | Record real frames with the [watchdog](https://mdeck.games/docs/graphics) and complete [manual QA](https://mdeck.games/docs/trc). |

Keep release approval, legal attestations and [publishing](https://mdeck.games/docs/publishing) under creator control. The server's local checks do not grant publishing authority.
