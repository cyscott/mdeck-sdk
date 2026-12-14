---
docId: MD01-DOC-11
slug: mcp
section: Tooling & AI Workflow
order: 14
title: MCP Server & AI-Assisted Development
summary: Connect a local coding assistant to the SDK contracts, inspect actual assets, and distinguish estimates from on-disk TRC results.
---

## 1. Option B — Connect the MDeck MCP Server & CLI

**MD-01 · SDK 0.2.0.** `@mdeck/mcp` installs `mdeck-mcp`, a Model Context Protocol server that communicates over standard input and output. `@mdeck/cli` supplies `mdeck`. Both use `@mdeck/validator`. The assistant and server run outside the game sandbox. No Makebelieve installation is necessary. Assistants without tool support can use [Option A](https://mdeck.games/docs).

```text
 assistant -> MCP client -> mdeck-mcp -> installed SDK source and manuals
                 stdio          |
                                +-> validator <- staged files or .mcart
                                      ^
 developer terminal -> mdeck ----------+
```

## 2. Connect a client

### Standalone GitHub release

With Node.js 24+ and npm, register the server without a checkout.

```sh
codex mcp add mdeck -- npx -y https://github.com/cyscott/mdeck-sdk/releases/download/mcp-v0.2.0/mdeck-mcp-0.2.0.tgz
```

Start a new session. For other clients, use `npx` as the command and pass `-y` and the release URL as separate arguments. Games created by the standalone server include local library archives in `vendor/`. Run `npm install` and `npm run build` in the new project folder. Pass the absolute path of `game.mcart` as `path` to `mdeck_run_cartridge`, or as `mcart` to `mdeck_run_quality_check`. Headless QA requires Chromium (`npx -y playwright@1.66.0 install chromium`).

### Local SDK checkout

Use this method if you are developing the server. Choose one registration method per client.

Use Node.js 24 or later. Install the [MIT SDK](https://github.com/cyscott/mdeck-sdk) workspace dependencies with `npm install` from `mdeck-sdk`, then `npm run build`. Confirm the CLI is working:

```sh
node packages/cli/bin/mdeck.mjs limits
```

Register a **stdio** server using `mdeck-mcp` when it is on the client's PATH. Alternatively, point the client directly at the SDK checkout. For clients that accept `mcpServers`, replace the example absolute path below. Do not paste a shell command into the `command` field.

```json
{
  "mcpServers": {
    "mdeck": {
      "command": "node",
      "args": ["/absolute/path/to/mdeck-sdk/packages/mcp/bin/mdeck-mcp.mjs"]
    }
  }
}
```

For Codex CLI, from the SDK root in a POSIX shell:

```sh
codex mcp add mdeck -- node "$PWD/packages/mcp/bin/mdeck-mcp.mjs"
codex mcp list
```

Start a new assistant session. Expect `mdeck-mcp` version `0.2.0` at initialization. Call `tools/list` and `resources/list`. Example resources: `mdeck://contracts/hal`, `mdeck://docs/hardware`. Request the index by document ID `MD01-DOC-02`, not an empty slug. Do not enter natural language in the server's terminal; it expects JSON-RPC. Remove the Codex registration with `codex mcp remove mdeck`.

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

Valid template names: `minimal-2d`, `velocity-racer`, `horizon-flight`, `stage-3d`, `link-coop`. Use [CLI pack](https://mdeck.games/docs/packaging) to write the archive. A proposed tool call is not evidence of execution.

### Play the local build

Call `mdeck_run_cartridge` with `{"path":"/absolute/path/out/my-game.mcart"}`. The browser opens automatically and watches for repacks by default, equivalent to `mdeck run ./out/my-game.mcart --watch`. Use `open: false` in headless sessions or `watch: false` for one build. Port `0` selects a free loopback port. Every successful launch and reload plays the forced 3.4-second MD-01 boot sequence. A rejection reports the validator's codes and fixes; it never runs the broken build.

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
| `mdeck_publish_game` | Submit the approved game release. This is a write, not a dry run. |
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
