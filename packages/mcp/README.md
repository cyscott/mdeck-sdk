# MDeck 01 MCP server

Use **Node.js 24+** and npm. This GitHub release includes the local server, 19 tools, manuals, engine contracts, validator and five starter projects. The first launch downloads third-party dependencies. You can use it without an SDK checkout or MDeck account.

## Connect to Codex

```sh
codex mcp add mdeck -- npx -y https://github.com/cyscott/mdeck-sdk/releases/download/mcp-v0.2.0/mdeck-mcp-0.2.0.tgz
codex mcp list
```

Start a new Codex session. If you already registered a different server under `mdeck`, remove that registration with `codex mcp remove mdeck` before switching. Other stdio clients can use this configuration.

```json
{
  "mcpServers": {
    "mdeck": {
      "command": "npx",
      "args": ["-y", "https://github.com/cyscott/mdeck-sdk/releases/download/mcp-v0.2.0/mdeck-mcp-0.2.0.tgz"]
    }
  }
}
```

## Make a game

Try this request in a trusted development folder.

> Use MDeck's list_docs and scaffold_game tools to make a minimal-2d game in a new orbit-game folder. Inside it, run npm install and npm run build. Validate game.mcart with validate_project and play it with mdeck_run_cartridge. Keep it local.

Choose `minimal-2d`, `stage-3d`, `velocity-racer`, `horizon-flight` or `link-coop`. Keep the project's `vendor/` folder with its source. Run `npm run dev` for a live preview. Run `npm run build` after edits to refresh `game.mcart`. The starter build includes the cover and bundled imports. For separate assets, extend the staging step in `build.mjs`.

Use absolute paths for tool calls. The optional headless QA tool requires Chromium. Install it with `npx -y playwright@1.66.0 install chromium`. Publishing tools require an MDeck login and explicit approval. Review file writes and release actions before allowing them.

[SDK and manuals](https://github.com/cyscott/mdeck-sdk) · [Play a cartridge](https://mdeck.games/play) · [MIT license](https://github.com/cyscott/mdeck-sdk/blob/main/LICENSE)
