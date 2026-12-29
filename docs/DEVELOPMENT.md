# Developing LrC-AVG

For working on LrC-AVG from this repository. To install and use it, see the [README](../README.md).

The project is built with Claude Code. Its rules are in [`CLAUDE.md`](../CLAUDE.md) and [`.claude/rules/`](../.claude/rules/): the stack (01), sourcing (02), Lightroom and the SDK (03), and the workflow (04). The specs (PRD, architecture, tool contracts, phase plans) are kept outside the repository; the reports here in `docs/reports/` are their public record.

## Architecture

```
Claude Desktop ──stdio MCP──► lrc-avg engine (Node/TS) ──LrSocket (127.0.0.1)──► Lightroom Classic plugin (Lua)
                                 metrics (sharp), session state,                 applyDevelopSettings, previews,
                                 guardrails, intents, provenance logs            snapshots, virtual copies, HUD
```

The loop is Claude-orchestrated (`lr_begin_session` → `lr_step` … → `lr_end_session`); the engine is a stateful step function that enforces a pass cap, step decay and clipping guardrails itself. The engine is a fork of [Automaat/lightroom-mcp](https://github.com/Automaat/lightroom-mcp), vendored read-only under `vendor/automaat/` (see the README's NOTICE).

## Repository layout

| Path | Contents |
|---|---|
| `engine/` | Node/TS MCP server: `src/` (strict ESM TypeScript), `tests/` (vitest), `intents/` (the bundled intents), `schemas/` (generated JSON Schemas) |
| `engine/src/devtools/` | Check harnesses and build scripts; not in the package |
| `engine/src/setup/` | `lrc-avg-setup`, which writes the Claude Desktop entry |
| `plugin/LrC-AVG.lrplugin/` | The Lightroom plugin (Lua) |
| `plugin/spec/` | busted specs of the plugin's Lua, run outside Lightroom ("Lua lint and specs" below) |
| `plugin/spikes/`, `spikes/` | Phase 0-5 spike plugins and scripts (throwaway) |
| `docs/` | Reports (`reports/<phase>/`), the Automaat survey, environment and dependency records, the Phase 0 handover |
| `vendor/automaat/` | Upstream reference snapshot (read-only) |
| `fixtures/`, `logs/`, `release/`, `tests/golden/*.jpg` | Test photos, development logs, packaged assets, golden renders: on disk only, gitignored |

## Requirements

Windows 10 or 11, Lightroom Classic 15.0 or later (developed on 15.5.1 to 16.1), Node.js 22 or newer (developed on 24.11.1). No Python anywhere in the project, tooling included (rule 01).

## Build and test

In PowerShell, from the repo root:

```powershell
npm install          # engine + spikes workspaces
npm run build        # tsc -> engine\dist
npm test             # vitest
npm run typecheck    # engine src + tests, spikes
```

All four pass before every commit (rule 04).

**Tool profiles** (issue #165, `engine/src/mcp/profiles.ts`): the server lists the tools of the profile `LRC_AVG_TOOLS` names: `full` (default), `edit`, or groups with commas between (issue #366, `TOOL_GROUPS` in `engine/src/mcp/defs-shared.ts`). **A new tool names its `groups`**, or it does not compile; `core` is for the few tools every group needs. `full` is `TOOL_DEFS` (`engine/src/mcp/server.ts`), so a new tool is in it with nothing else to change; to put a tool in `edit` as well, add its name to `EDIT_TOOLS` (`engine/tests/tool-profiles.test.ts` fails on a name that is not registered) and update the list in the README "Tool profiles". The setup keeps a copy of the variable and values (`TOOLS_ENV`, `TOOL_PROFILES` in `engine/src/setup/desktop-config.ts`, since `setup` imports no other module); the same test compares them.

## Development install

Use this instead of the README's setup, not next to it: both write the same Claude Desktop entry, `lrc-avg`, and the last one run wins [handle: `engine/src/setup/desktop-config.ts:4-7, 22` `SERVER_NAME`]. The repo's plugin is **LrC-AVG (dev)**, `com.lrcavg.gateway.dev`; the setup and the release zip (`npm run package`) stage it as `com.lrcavg.gateway` [handle: `plugin/LrC-AVG.lrplugin/Info.lua:36-37`, `engine/src/devtools/package-cli.ts`, `engine/src/setup/plugin-id.ts`]. To test the setup on a development PC, use the clean room (`npm run cleanroom -- --park`, then `--restore`; see `CLAUDE.md` "Commands").

1. **Plugin:** in Lightroom, **File > Plug-in Manager > Add**, and choose this repo's `plugin\LrC-AVG.lrplugin` folder. Never copy it into Lightroom's `Modules` folder.
2. **Engine:** `npm run desktop:install`. It builds the engine and points the `lrc-avg` entry at this repo's `engine\dist\mcp\main.js`, with `LRC_AVG_LOG_DIR` set to the repo's `logs\` folder [handle: `engine/src/devtools/install-desktop-config-cli.ts:31`], so the dev Claude Desktop sessions log there. The other clients' entries ([`CLIENTS.md`](CLIENTS.md)) set no `LRC_AVG_LOG_DIR`, so their engines log to the default folder, `%LOCALAPPDATA%\LrC-AVG\logs`, or the settings page's Log folder [handle: `engine/src/settings/folders.ts` `log()`]. Then quit Claude Desktop from its tray icon and start it again.
3. After each `npm run build`, restart Claude Desktop to run the new engine; after a plugin change, restart Lightroom. Claude Desktop starts the engine and keeps it running [handle: `engine/src/mcp/main.ts:6-10`]; that a running engine does not pick up a rebuilt `dist` is [inference] (Node loads the modules once).

Development overrides are read from `LRC_AVG_*` environment variables: the ports and token file in `engine/src/mcp/dev-overrides.ts`, the folders in `engine/src/settings/folders.ts` and `engine/src/presets/folder.ts`. The Deck's executable (Phase 7) is `LRC_AVG_HUD_EXE` (`engine/src/hud/launch.ts`).

## Lua lint and specs

The plugin's Lua has its own gate (issue #213): selene lints `plugin/LrC-AVG.lrplugin/` with `selene.toml` and the Lightroom globals in `lightroom.yml`, and busted runs the specs in `plugin/spec/` (`.busted`). The CI workflow `.github/workflows/lua.yml` runs both on Ubuntu, Lua 5.1, on every pull request to `main`. Pinned versions: [`DEPENDENCIES.md`](DEPENDENCIES.md) "Lua tooling".

```powershell
npm run lua:lint     # selene; says where to get it when selene.exe is not on PATH
npm run lua:test     # busted; says so when it is not on PATH (CI runs it)
```

- **selene on Windows** is one file: download `selene-0.32.0-windows.zip` from https://github.com/Kampfkarren/selene/releases/tag/0.32.0, unzip `selene.exe` into a folder on your `PATH` (for example `$env:USERPROFILE\bin`), and check with `selene --version` (it prints `selene 0.32.0`). With it on PATH, `npm run lua:lint` printed `0 errors`, `0 warnings` [handle: `npm run lua:lint` on branch `phase-11/lua-quality-gate`, 2026-10-28].
- **busted on Windows** needs Lua 5.1 and LuaRocks, and LuaRocks builds busted's C module (luasystem) with a C compiler. That set-up was not tried on a Windows PC [unverified], so the specs run in CI for now. Where Lua 5.1 and LuaRocks are installed: `luarocks --lua-version=5.1 install busted 2.3.0-1`, then `npm run lua:test` from the repo root.
- A spec loads a plugin module outside Lightroom: `plugin/spec/spec_helper.lua` stubs `import` (each SDK namespace is an empty table the spec fills) and `LrTasks.pcall`, and `helper.load(name, stubs)` loads a module with stand-ins for the modules it requires. The specs cover `Json.lua`, the path helpers of `KeywordTree.lua`, `Pending.lua`, `Dispatch.handleLine`, `Sockets.lua` (the flags its callbacks set, the generations, rebind or re-arm) and `Denoise.apply` (its refusals and the branches of its steps 3-5).
- **The read-gate spy** (rule 03): `helper.catalog(methods)` is a catalog whose `insideGate` lists each yielding query or batch read (`helper.OUTSIDE_GATE`, the list of `engine/tests/lua-read-gate.test.ts`) made while its `withReadAccessDo` runs, and `reads` counts the gates. A spec that drives a module through it asserts `insideGate` is empty; unlike the static test, the spy also sees a call made through another function. `ReadGate_spec.lua` checks `Photos.lua` and `Pending.lua` this way; `Denoise_spec.lua` uses it too.
- **Coverage:** CI runs `busted --coverage` and then `luacov` (`.luacov`: only `plugin/LrC-AVG.lrplugin/`, files no spec loads at 0 %), and prints luacov's summary in the job log and the run's summary page. It is reported, not a gate. Locally, with luacov installed (`luarocks --lua-version=5.1 install luacov 0.17.0-1`): `busted --coverage`, then `luacov`; the report is `luacov.report.out` (gitignored).

## Live checks on a throwaway catalog

The checks that write to photos (`masks:carry`, `masks:combine`, `masks:kinds`, `masks:crop`, `masks:verify`, `masks:parity`, `denoise:check`, `phase2:check` to `phase5:check`, `phase8:check`) refuse to run unless the catalog open in Lightroom is marked as a throwaway one (issue #213). Mark it once with `npm run catalog:throwaway`: it shows the open catalog's path, asks y/n, and writes `lrc-avg-throwaway.json` beside the `.lrcat`. To run a check on an unmarked catalog anyway, add `-- --i-know` (`npm run masks:verify -- --i-know`). The path comes from the plugin's hello (`catalog:getPath()`, `plugin/LrC-AVG.lrplugin/Bridge.lua`), so a plugin loaded before this change is refused until it is reloaded. Report: [`reports/phase11/THROWAWAY.md`](reports/phase11/THROWAWAY.md).

## The parity runner

Each feature of the parity run brings its own Lightroom check, as one file, and three commands run them (`engine/src/devtools/parity/`):

| Command | Runs | Who |
|---|---|---|
| `npm run parity:probes` | `parity/probes/*.ts` that ask nothing | Claude Code |
| `npm run parity:auto` | `parity/auto/*.ts` | Claude Code |
| `npm run parity:session` | the probes that ask something, then `parity/session/*.ts` | Jim |

**Add a check:** add one file to the folder. Its name is its id, and the names give the order. There is no list to edit, so two pull requests do not collide.

```ts
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "a mask's Amount is written and read back",
  issues: [400],
  run: async (kit) => {
    const [photo] = await kit.photos(["20260907-_OZ80093.NEF"]); // a copy, imported and removed by the runner
    await kit.step("the value is kept", async () => {
      const detail = await kit.call("lr_get_metadata", { uuids: [photo!.uuid] });
      return { checks: { "no refusal": detail["code"] === undefined }, detail };
    });
  },
};
```

- `kit.step` says what must hold; `kit.finding` keeps an answer; `throw new Skip("why")` when the PC has no suitable photo. A check that asks Jim something sets `asks: true` and uses `kit.ask`; `kit.selected(5, "of one sunset")` asks Jim to select photos, asks again while there are fewer than 5, and gives their uuids. `throw new RestartNeeded("why")` when Lightroom may hang after what the check did: its photos stay until the next check, and the run goes on only when Lightroom still answers and renders a photo within a minute.
- A step that fails, or a check that breaks, does not stop the others, unless Lightroom no longer answers after a `RestartNeeded`. Results are written after every check to `%TEMP%\LrC-AVG\parity\<stage>\run-<time>\results.json`. The same command goes on with an unfinished run of the same build; `-- --new` starts over and `-- --only <id>` runs one.
- Nothing is written unless `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat` is open, carries the throwaway mark, and Lightroom runs this build's plugin. Lightroom loads the plugin from the main folder, so that folder must be on the same build.
- `npm run parity:restart` loads a new plugin build without mouse control: it closes Lightroom normally, opens the checks catalog again and waits for the plugin. It took 26 s, 13 of them to close [handle: `npm run parity:restart`, 2026-12-28, "Restart: WORKED", plugin loaded 14:09:38Z].

## Packaging

### The setup

```powershell
npm run setup:build
```

builds the unsigned `release\LrC-AVG-Setup-<version>.exe` and `release\SHA256SUMS.txt`: a clean engine build, the pinned Node.js (`tools/setup/node-pin.json`, each download checked by SHA-256), the engine with its production packages from the lockfile, the plugin, the notices, then the Tauri NSIS build with `hud/src-tauri/tauri.setup.conf.json` [handle: `tools/setup/build.ts:1-13`]. It needs Rust (rustup, MSVC) as `npm run deck:build` does. `-- --version 0.99.0` makes a test build under another version.

### A release

[`.github/workflows/release.yml`](../.github/workflows/release.yml) builds the same setup on GitHub's Windows runner. A tag `v<version>` (or `v<version>-rc.<n>`, a pre-release) that matches `engine/package.json` attaches the setup, `lrc-avg-<version>.mcpb`, `LrC-AVG.lrplugin-<version>.zip` and `SHA256SUMS.txt` (all three listed) to a draft release, which is then published by hand. After publishing, update `server.json` (`version`, the `.mcpb` URL and its `fileSha256` from `SHA256SUMS.txt`) in a PR, then run `mcp-publisher publish` from the repo root to update the MCP Registry entry `io.github.jimjohnbeebe-jpg/lrc-avg` (`mcp-publisher login github` first; install: https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx). A pull request that changes `tools/setup/`, `hud/src-tauri/`, the lockfile or the workflow builds the setup without releasing it; its run keeps the files as the `setup` artifact. The setup is not signed: README "Why the setup is not signed", issue #171.

### The plugin's photo fields: no way back to a lower schemaVersion

`plugin/LrC-AVG.lrplugin/MetadataDefinition.lua` has a `schemaVersion`. 1.10.0 has 1; photo locks (issue #403) raise it to 2. Lightroom moves a catalog's plug-in fields up when a build with a higher number opens it, and a build with a lower number then no longer fits that catalog: Lightroom 16.1 said "Could not upgrade your catalog… plug-in metadata" and switched the plugin off for all catalogs until it was enabled by hand in the Plug-in Manager [unverified: seen 2026-12-28 on Jim's PC by the project's PC session, not saved in this repository]. Others have met the same: https://regex.info/blog/2016-09-15/2731 (comment by "Charles", and the reply) [community].

- **Never open a catalog you care about with a build of a higher number until that build is to stay.** The development plugin and the shipped one keep fields of their own [inference: they belong to the plugin's ID], so each counts on its own.
- **In the checks catalog,** once it is at 2, load only builds at 2 or higher. For an older branch, merge the branch that raised it first, or use a catalog that never saw it.
- **If it happened:** load a build with the higher number, then enable the plugin in **File > Plug-in Manager**.
- **Raise the number at most once per release,** with all new fields together, and say so in the release notes: "After this update, LrC-AVG 1.10.0 and earlier no longer work with the catalogs you opened. Your photos and edits are not affected."

### The npm package and the plugin zip

```powershell
npm run package
```

writes the two release assets to `release\`: `lrc-avg-<version>.tgz` (the engine, its file list checked against `engine/src`) and `LrC-AVG.lrplugin-<version>.zip` (the plugin folder plus `LICENSE`). It packs the working tree [handle: `engine/src/devtools/package-cli.ts:11`], so build release assets from a clean checkout of the tagged commit. It also writes `lrc-avg-<version>.mcpb`. The `.mcpb` and the zip are release assets (the release workflow runs `npm run package`; v1.10.0's were built from its tag and added on 2026-11-09); the `.tgz` is not, and installing from npm is issue #172. The package smoke test is `docs/reports/phase6/package-smoke/smoke.txt`.

## Other commands

| Command | What it does |
|---|---|
| `npm run schemas` | Regenerates `engine\schemas\*.schema.json` from the zod schemas (a test fails when they are stale) |
| `npm run preset:capture` | Copies Lightroom's own reference preset and its photo's settings into `engine\tests\fixtures\presets\` (`--precheck`; `--second` for the second raw reference; `--rendered` and `--rendered-mono` for the two JPEG references, `docs\reports\phase8\presets-rendered.md`) |
| `npm run preset:pin` | Regenerates `engine\src\params\preset-format.lrc15.json` from those references (a test fails when it is stale) |
| `npm run goldens` | After a Phase 3 check: golden JPEGs to `tests\golden\` (gitignored) and `golden.json` (committed) |
| `npm run phase1:check` … `npm run phase5:check`, `npm run wb:check`, `npm run offline:check`, `npm run phase8:check` | The acceptance checks against Lightroom (and Claude Desktop from Phase 2 on). Each one's steps and results are in its report under `docs\reports\` |
| `npm run clients:probe` | Issue #155 R5: each installed AI client CLI (Claude Code, OpenCode, Hermes, Antigravity, Codex) started headless against the built engine and the Lightroom simulator, no Lightroom; run by Claude Code (`docs\reports\phase8.5\clients-probe.md`) |
| `npm run clients:check` | Issue #155 R6: builds the Deck, then every installed client CLI (not Codex) edits the selected photo in Lightroom, T2-T7 with Jim's y/n, plus one Claude Desktop chat; resumes after a stop (`-- --new` starts over) (`docs\reports\phase8.5\clients.md`) |
| `npm run develop:check` | Issue #214: the Develop parity tools (Auto, Reset, process version, snapshots, virtual copies, `lr_get_metadata raw`) on two raw virtual copies selected in Library (`docs\reports\phase11\DEVELOP-PARITY.md`) |
| `npm run presets:check` | Issue #215: the six Develop preset tools on one selected virtual copy (`docs\reports\phase11\PRESET-PARITY.md`) |
| `npm run stats:check` | Issue #216: `lr_get_photo_stats` on 2-20 selected photos, fast against exact previews (`docs\reports\phase11\METRICS-PARITY.md`) |
| `npm run locks:check` | Issue #403: photo locks, unattended, in a throwaway catalog with a photo; `-- --undo` and `-- --after` follow the user's two steps (`docs\reports\phase11\PHOTO-LOCKS-403.md`). The development plugin and the installed one keep separate locks |
| `npm run catalog:check` | Issue #218: the new catalog and metadata tools on one photo in a throwaway or copied catalog (`docs\reports\phase11\CATALOG-PARITY.md`) |
| `npm run export-preset:check` | Issue #351: exports with saved export presets in a throwaway catalog, each file measured (`docs\reports\phase11\EXPORT-PRESETS-351.md`) |
| `npm run catalog-guard:check` | Issue #354: approved catalogs, unattended, in a throwaway catalog with a photo (`docs\reports\phase11\CATALOG-GUARD-354.md`) |
| `npm run catalog:throwaway` | Issue #213: marks the open catalog as a throwaway one, so the live checks run on it ("Live checks on a throwaway catalog" above; `docs\reports\phase11\THROWAWAY.md`) |
| `npm run lua:lint`, `npm run lua:test` | Issue #213: selene and busted on the plugin's Lua ("Lua lint and specs" above) |
| `npm run perf:check` | Issue #212: read-only timings of the catalog reads, p50/p95; `-- --label baseline` before the speed-up, `-- --label after` after it (`docs\reports\phase11\PERF.md`) |
| `npm run perf:check -- --batches` | Issue #369: long file name lists and the metadata of up to 3,000 photos, with a ping beside them; read only (`docs\reports\phase11\SCENES-401.md`) |
| `npm test` (`engine\tests\sdk-coverage.test.ts`) | [`SDK_COVERAGE.md`](SDK_COVERAGE.md): the Lightroom Classic SDK feature list, checked against the SDK pin and the registered `lr_*` tools |
| `npm run sdk:pin -- <kit folder>` | Writes the SDK pin `docs\sdk\sdk-<version>.json`: names, argument names, the version each entry is first supported in and a hash of its text, none of Adobe's text |
| `npm run sdk:diff -- <old kit or pin> <new kit or pin>` | Lists what changed between two SDKs |
| `node spikes\S1\measure.ts` | Spike scripts run directly (Node type stripping) |
| `node engine\dist\mcp\main.js` | The stdio MCP server, as Claude Desktop starts it |

The Lightroom checks of epic #207 parity batch 1, in the order Jim runs them: [`reports/phase11/PARITY-BATCH1-CHECKS.md`](reports/phase11/PARITY-BATCH1-CHECKS.md). `npm run package` also writes `release\lrc-avg-<version>.mcpb` (issue #219, `docs\reports\phase11\DISTRIBUTION.md`).

## Workflow

Every change reaches `main` through a pull request from a `phase-<n>/<topic>` or `fix/<topic>` branch, reviewed by Greptile (CodeRabbit from 2026-10-03 to 2026-10-04), with every finding triaged in a table on the PR before the merge. The full rule is [`.claude/rules/04-workflow.md`](../.claude/rules/04-workflow.md); a summary is [`REVIEW_WORKFLOW.md`](REVIEW_WORKFLOW.md). Source files are kept to 300 lines (400 enforced by `engine/tests/module-size.test.ts`), as rule 01 sets out.
