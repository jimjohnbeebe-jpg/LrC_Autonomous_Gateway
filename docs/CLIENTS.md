# LrC-AVG with other AI apps

LrC-AVG's engine is a standard MCP server that runs on this computer (stdio). The setup writes Claude Desktop's entry by itself ([README](../README.md#install)). Other MCP clients can start the same engine; each one needs an entry that runs the Node.js the setup installed with the engine's `main.js`. **The model must be able to see images:** the AI judges each pass by looking at a render.

Where a claim below carries a mark, the marks are those of [`.claude/rules/02-sourcing.md`](../.claude/rules/02-sourcing.md): `[handle: …]` can be checked, `[unverified]` has not been observed, `[inference]` is reasoning, `[stated]` is the author's word.

## The two paths

The setup installs into `%LOCALAPPDATA%\LrC-AVG` [handle: `hud/src-tauri/tauri.conf.json` `productName`, `tauri.setup.conf.json` `installMode: currentUser`; `hud/src-tauri/windows/hooks.nsh:25-26`]. Every entry uses the same two files:

| In the snippets | File |
|---|---|
| `<node>` | `%LOCALAPPDATA%\LrC-AVG\resources\node\node.exe` |
| `<main.js>` | `%LOCALAPPDATA%\LrC-AVG\resources\engine\dist\mcp\main.js` |

Config files do not expand `%LOCALAPPDATA%` [inference: they are read as plain JSON, YAML or TOML], so write the full paths. To print them, run in PowerShell:

```powershell
"$env:LOCALAPPDATA\LrC-AVG\resources\node\node.exe"
"$env:LOCALAPPDATA\LrC-AVG\resources\engine\dist\mcp\main.js"
```

In JSON, write each `\` as `\\`. The YAML and TOML snippets use single quotes, which take `\` as it is.

When an edit starts, the AI can name its own model; Lightroom's HUD and the Deck then show **name · model**.

| Client | Status |
|---|---|
| Claude Desktop | The setup writes its entry |
| Claude Code | Tested 2026-10-16 ([`reports/phase8.5/clients.md`](reports/phase8.5/clients.md)) |
| OpenCode | Tested 2026-10-16 (same report); 2.7.0 with a full round of jobs 2027-01-01 (`docs/reports/phase11/QA-1.11.0.md`) |
| Hermes Agent | Tested 2026-10-16 (same report) |
| Antigravity CLI | Tested 2026-10-16 (same report) |
| Antigravity desktop app | In use by Jim on 2027-01-01 with the 1.11.0 test build [stated: Jim, "It is working"] |
| Codex CLI | Inferred, not tested (the probe of 2026-10-29 did not get past Codex's sign-in, which it could not refresh) |
| Cursor | Inferred, not tested |
| VS Code (GitHub Copilot) | Inferred, not tested |
| Windsurf | Inferred, not tested |

"Inferred" means the entry is written from the app's documentation, read on the date given with it, and has not been run [inference: the shape matches the other entries, but no run confirms it]. Codex: `npm run clients:probe` with `LRC_AVG_PROBE_CLIENTS=codex` on 2026-10-29 stopped at Codex's first turn with "Your access token could not be refreshed. Please log out and sign in again." [handle: run by Claude Code from the branch `fix/distribution-docs`, codex-cli 0.154.0; its JSON events ended in `turn.failed` with that message, 3.3 s after the start; the probe's rewritten `docs/reports/phase8.5/clients-probe.*` were not committed]. `codex login status` had printed "Logged in using ChatGPT" just before [handle: the same session], so that check does not show an expired token.

The tests ran against the engine built from this repository, not the installed one [handle: `docs/reports/phase8.5/clients.md:37`, `npm run deck:build` then `engine\dist\devtools\clients-check-cli.js`]. That the installed paths work the same is [inference]: it is the same `main.js` started by another `node.exe`.

**Add the entry before the first edit.** Without it the client has no LrC-AVG tools, and the AI may go looking for the engine on disk instead: on 2026-10-16 Antigravity ran the engine's files directly and OpenCode wrote its own MCP client for them, both from the source folder on the development PC [handle: OpenCode session `ses_ebb672f73ffeZ0SEbaG7NU9115`, `opencode session export`; Antigravity transcript `%USERPROFILE%\.gemini\antigravity-cli\brain\e8187652-…\.system_generated\logs\transcript.jsonl`]. If the AI starts reading folders or writing scripts when you ask for an edit, stop it and check the entry.

**One AI app, chat or task at a time.** Only one LrC-AVG engine at a time can talk to Lightroom. It keeps Lightroom until 60 s after its last tool call, and for as long as its edit is open [handle: `engine/src/mcp/main.ts` `IDLE_RELEASE_MS`, `keepWhile`; `engine/src/mcp/bridge-gate.ts` `endUse`]. Every other engine, in another app or in another Claude Desktop chat or Cowork/Code task, answers `ENGINE_BUSY` until then [handle: `docs/reports/phase11/SHARED-CONNECTION-DESIGN.md` section 6 "Observed": a Cowork task got `ENGINE_BUSY` twice within 60 s of the chat's calls]. End the edit in the other one, wait a minute, then ask again (issue #211, option B; README "Known limitations").

Start the client again after you change its configuration [inference: the clients below read their MCP configuration when they start].

**A smaller tool list.** For a model that struggles with LrC-AVG's 115 tools, set the environment variable `LRC_AVG_TOOLS` to `edit` in the entry (in JSON: `"env": { "LRC_AVG_TOOLS": "edit" }`; with `claude mcp add`: `-e LRC_AVG_TOOLS=edit`). The engine then lists only the 17 tools of an edit. From the next release, groups can be named too, alone or with commas between, such as `edit,library` ([README "Tool profiles"](../README.md#tool-profiles)) [handle: `engine/src/mcp/profiles.ts`; `engine/tests/tool-profiles.test.ts`]. That each client below passes the variable on is [unverified]; `lr_help` names the profile in force (`tool_profile`).

**Look, change nothing.** `LRC_AVG_READ_ONLY` set to `true` in the same `env` lists only the tools that change nothing and refuses the others ([README "Tool profiles"](../README.md#tool-profiles)). That a client passes it on is [unverified]: before relying on it, ask the AI to call `lr_help` and check that `read_only` says `on: true`.

## Claude Code

For every project of this Windows account, in PowerShell:

```powershell
claude mcp add --scope user lrc-avg -- `
  "$env:LOCALAPPDATA\LrC-AVG\resources\node\node.exe" `
  "$env:LOCALAPPDATA\LrC-AVG\resources\engine\dist\mcp\main.js"
```

Or, for one project, a `.mcp.json` in its folder:

```json
{ "mcpServers": { "lrc-avg": { "command": "<node>", "args": ["<main.js>"] } } }
```

[handle: https://code.claude.com/docs/en/mcp, read 2026-10-15]

## OpenCode

**OpenCode's background server stays after you close OpenCode.** By default one shared server runs for your user account, and it keeps its LrC-AVG engine: an edit left open there keeps Lightroom busy for every other AI app, and the engine holds files of LrC-AVG during an update [handle: on Jim's PC the server and its engine still ran after the window was closed, 2027-01-01; reported by the PC session]. Two ways out:

- `opencode service stop` ends it for now.
- `opencode service set disabled true` ends it and makes private servers the default; `opencode service unset disabled` goes back [handle: https://opencode.ai/docs/cli/, read 2027-01-01]. Jim runs it this way since 2027-01-01 [stated: Jim, passed on by another thread]. Whether a private server ends when its window closes is [unverified].

OpenCode 2.x, in `%USERPROFILE%\.config\opencode\opencode.jsonc` [handle: `opencode debug config` lists that file, OpenCode 2.0.30, 2026-10-16]. OpenCode allows most tools without asking by default [handle: https://opencode.ai/docs/permissions/, read 2026-10-16], so the entry below also makes it ask before anything except LrC-AVG's own tools:

```json
{
  "permission": { "*": "ask", "lrc-avg_*": "allow" },
  "mcp": { "servers": { "lrc-avg": { "type": "local", "command": ["<node>", "<main.js>"] } } }
}
```

`opencode mcp list` should then show `✓ lrc-avg  connected` [handle: run from `%USERPROFILE%\Documents`, 2026-10-16]. Whether `lrc-avg_*` matches the names OpenCode gives LrC-AVG's tools is [unverified]: if OpenCode asks before every `lr_` call, it does not. OpenCode 1.x took `mcp.lrc-avg` without `servers`; 2.x still reads that form but marks it deprecated [handle: https://opencode.ai/config.json, read 2026-10-16].

An edit can go on in the background server after you close the OpenCode window [stated: Jim, 2026-10-16]. `opencode --standalone` runs a private server instead of the background service [handle: `opencode --help`, 2.0.30]; whether that ends the edit when the window closes is [unverified].

## Hermes Agent

In `%LOCALAPPDATA%\hermes\config.yaml` [handle: https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp, read 2026-10-15]:

```yaml
mcp_servers:
  lrc_avg:
    command: '<node>'
    args: ['<main.js>']
```

## Antigravity CLI and desktop app

In `%USERPROFILE%\.gemini\config\mcp_config.json` [handle: https://antigravity.google/docs/mcp?tab=cli, read 2026-10-15]:

```json
{ "mcpServers": { "lrc-avg": { "command": "<node>", "args": ["<main.js>"] } } }
```

**Approve LrC-AVG once.** Antigravity asks for permission for each LrC-AVG function by default. To approve the whole server, open **Settings > Permissions > Tool permissions > MCP tools**, click **Add**, choose **Allow** and enter `lrc-avg/*`. In the command-line version, type `/permissions` and add `mcp(lrc-avg/*)` as an Allow rule. The name must match the server's name in Antigravity, and an Ask rule wins over an Allow rule [handle: https://antigravity.google/docs/permissions/?tab=cli and https://antigravity.google/docs/mcp?tab=cli, read 2027-01-01]. With the rule in place, Antigravity no longer asks before edits or exports. Jim ran the 1.11.0 test build in the current Antigravity desktop app on 2027-01-01, with the model Jim calls Gemini Neon at high effort, and confirmed that the approval works there [stated: Jim, "That works"]. The command-line rule is from the documentation only [unverified].

Antigravity keeps tool descriptions, long answers and preview pictures in files of its own and reads them from there, so do not tell it to open no files at all: name the folders it must leave alone [reported by Gemini in Jim's session of 2027-01-01; not checked by us].

## Codex CLI

Inferred, not tested [stated: Jim, 2026-10-15, "I do not have Codex or ChatGPT … these will have to be inferred"]. In `%USERPROFILE%\.codex\config.toml`. Codex gives a tool call 60 s by default; `tool_timeout_sec` raises it, and whether LrC-AVG needs more is [unverified] [handle: https://learn.chatgpt.com/docs/extend/mcp?surface=cli, read 2026-10-15]:

```toml
[mcp_servers.lrc_avg]
command = '<node>'
args = ['<main.js>']
tool_timeout_sec = 120
```

## Cursor

Inferred, not tested. For every project, in `%USERPROFILE%\.cursor\mcp.json`; for one project, in `.cursor\mcp.json` in its folder [handle: https://cursor.com/docs/context/mcp, read 2026-10-29, "`~/.cursor/mcp.json` in your home directory"; that `~` is `%USERPROFILE%` on Windows is [inference]]. The page's table lists `type` as required for a stdio server, though its examples leave it out:

```json
{ "mcpServers": { "lrc-avg": { "type": "stdio", "command": "<node>", "args": ["<main.js>"] } } }
```

## VS Code (GitHub Copilot)

Inferred, not tested. VS Code keeps MCP servers in a `mcp.json` under the key `servers`, not `mcpServers`. Open the one of your user profile with the command **MCP: Open User Configuration** (or a project's `.vscode\mcp.json` with **MCP: Open Workspace Folder MCP Configuration**); **MCP: List Servers** starts and stops them [handle: https://code.visualstudio.com/docs/copilot/reference/mcp-configuration, read 2026-10-29]:

```json
{ "servers": { "lrc-avg": { "type": "stdio", "command": "<node>", "args": ["<main.js>"] } } }
```

The `edit` profile goes in `"env": { "LRC_AVG_TOOLS": "edit" }` in the same entry [handle: the same page, `env` in the stdio field table].

## Windsurf

Inferred, not tested. The Windsurf MCP page (https://docs.windsurf.com/windsurf/cascade/mcp) now redirects to https://docs.devin.ai/desktop/cascade/mcp, which names the app Devin Desktop and gives the file `%APPDATA%\devin\mcp_config.json` on Windows [handle: both URLs, read 2026-10-29; the redirect is a 307]. Which file an older Windsurf build reads is [unverified]:

```json
{ "mcpServers": { "lrc-avg": { "command": "<node>", "args": ["<main.js>"] } } }
```

Cascade sees at most 100 tools at a time, from all its servers together [handle: https://docs.devin.ai/desktop/cascade/mcp, read 2026-10-29]. LrC-AVG alone has 112 [handle: `engine/tests/mcp-v1-client.test.ts`], so it does not fit there whole: use the `edit` profile (`"env": { "LRC_AVG_TOOLS": "edit" }`) or a few tool groups [inference].

## Uninstalling

The LrC-AVG uninstaller removes only Claude Desktop's entry [handle: `hud/src-tauri/windows/hooks.nsh:133-145`, `setup-cli --remove`]. Delete the entries above from the other clients yourself; with LrC-AVG gone, they point at files that no longer exist.

## A development build

To point a client at an engine built from this repository instead, use your Node.js and the repo's `engine\dist\mcp\main.js`; see [`DEVELOPMENT.md`](DEVELOPMENT.md).
