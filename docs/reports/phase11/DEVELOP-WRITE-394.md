---
report: DEVELOP-WRITE-394
phase: "11"
status: SAME 2026-12-27 (runs 1 and 2); Jim: go
authored_by: "Claude Code (Opus 5.6): purpose, harness, steps, expected, 2026-12-27. Observed: from the file Jim's run saved. The verdict is Jim's."
date: 2026-12-27
---

# Can lr_set_develop_settings write without opening the photo in Develop? (issue #394)

## Purpose

`lr_set_develop_settings` opens each photo in Develop before it writes. On LrC 16.1 that took 20 to 54 s a photo [handle: `%TEMP%\LrC-AVG\bridge.log`, the calls of 2026-12-25 21:19-22:54 UTC and 2026-12-27 07:03 UTC]. `lr_sync_series` writes by the photo's uuid instead, without opening it: 13 photos in 2.2 s [handle: the same log].

Lightroom checks a write only on the photo open in Develop, so a read-back on another photo proves storage, not acceptance [handle: `docs\reports\phase8\S10.md`, run 1 against run 2]. The engine would check the ranges itself, as it already does before today's route [handle: `engine\src\params\sdk-passthrough.ts`]. The questions left:

1. For values in range, is the picture the same by both routes?
2. Are the values still the same after that photo is opened in Develop?
3. How long does each route take?
4. Do white balance (with `WhiteBalance` Custom), the tone curve, HSL and keys outside the canonical map arrive, and does the crop stay?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]):

- **SAME**, and by uuid much faster: a PR can move `lr_set_develop_settings` to the uuid route for photos that are not open in Develop.
- **DIFFERENT**: today's route stays, or stays for the keys that differ. Jim decides. A difference on the raw only can come from its fresh import: Lightroom puts its own values over writes while it works out a new raw [handle: `DEVELOP-309.md` "Probe"].
- **FAILED**: neither; the probe is run again.

## Harness

`npm run develop-write:probe` (`engine\src\devtools\develop-write-probe-cli.ts`, `develop-write-probe.ts`; tests in `engine\tests\develop-write-probe.test.ts`). It asks nothing, and the plugin is unchanged. It runs only on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`.

It imports two copies of a raw and two of a JPEG from the fixtures folder. Both copies get the same crop and are rendered. Then the same settings go to both: to one by `get_settings`, `create_snapshot` and `apply_settings` with its uuid, to the other by `lr_set_develop_settings`. At the end each photo written by uuid is opened in Develop, read and rendered again.

The settings: exposure, contrast, highlights, shadows, vibrance, three HSL sliders, the point curve, white balance (Kelvin on the raw, relative on the JPEG), and four keys outside the canonical map (`ParametricShadows`, `LensManualDistortionAmount`, `PerspectiveVertical`, `DefringePurpleAmount`).

"Same picture" is, beyond the difference of the two copies before any write, at most 0.3 levels of 255 on average and at most 4 for 99.9% of the values, the limits of [MASK-COPY-324.md](MASK-COPY-324.md) [inference: the limits]. Settings nobody wrote that differ between the two routes are listed as a note and do not decide.

The probe removes its photos and their files, and keeps the renders beside `develop_write_probe.json`.

**Not covered:** the photo open in Develop now, or opened there earlier; values out of range; a photo with masks, in HDR edit mode or edited before; Lightroom 15; what an edit by hand in Develop after the uuid write does.

## Pre-run findings (Claude Code)

- Against the simulated Lightroom the program ran to the end on a raw and a JPEG, answered SAME and removed its photos; on another catalog it wrote nothing [handle: Claude Code, 2026-12-27, the built CLI against `engine\tests\helpers\fake-plugin.ts` on scratch ports; the output was not kept]. This says nothing about Lightroom itself.
- The commands used are all in the plugin: `apply_settings`, `get_settings`, `create_snapshot`, `set_develop_settings`, `select_photo`, `export_preview`, `import_photo`, `remove_photos` [handle: `plugin\LrC-AVG.lrplugin\Dispatch.lua`].

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Wait until its Library shows, then press G.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway\.claude\worktrees\check-394
   ```
   ```powershell
   npm run develop-write:probe -- --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures
   ```
4. Do not click in Lightroom until PowerShell says "Develop write probe: SAME" (or DIFFERENT, or FAILED) and "put back: YES". That takes about five minutes [inference]. Lightroom goes to Develop by itself and ends there with no photo: press G.
5. In the same PowerShell window:
   ```powershell
   npm run version:check
   ```
6. When it says "Now quit Lightroom": File > Exit. Wait until PowerShell says "Version check: WORKED" (or FAILED), about a minute.
7. Start Lightroom with your normal catalog (File > Open Recent), start Claude Desktop again and say "done".

### If something goes wrong

- If it says "the open catalog is ...": do steps 2 and 3 again.
- If it says "not connected": wait until Lightroom shows its Library, press G, then do step 3 again.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO" or "FAILED": say so to Claude Code.

## Expected

| Compared, for the raw and the JPEG | Expected |
|---|---|
| The two copies before any write | alike |
| Values and crop after today's route | as written; the crop as set |
| Values and crop after the write by uuid | as written; the crop as set |
| Picture by uuid against today's route, before that photo is opened in Develop | same |
| Values and crop after it is opened in Develop | as written; the crop as set |
| Picture after it is opened in Develop | same |
| Time a photo, today's route | 20 to 54 s |
| Time a photo, by uuid | under 2 s [inference: from `lr_sync_series`, plus the snapshot] |

## Observed (Jim)

Jim ran it on 2026-12-27, 12:55 to 12:57 local, on LrC 16.1 with plugin and engine 1.10.0. **Headline SAME, put back YES** [handle: `%TEMP%\LrC-AVG\develop-write-probe\run-2026-12-27T20-55-25-522Z\develop_write_probe.json`].

- All five comparisons were the same for the raw and for the JPEG. No setting outside the ones written differed between the routes.
- All four photos were removed from the catalog.
- During each call of today's route Lightroom stalled three times: 5.2, 8.5 and 4.3 s on the raw, 4.7, 8.2 and 4.2 s on the JPEG [handle: `%TEMP%\LrC-AVG\bridge.log`, `stall-diag`, 12:55:44 to 12:56:20].

## Numbers

| Photo | Today's route | By uuid | Largest difference of the picture (mean; 99.9% within) |
|---|---|---|---|
| Raw | 14.1 s | 0.20 s | 0; 0 (largest 0) |
| JPEG | 13.3 s | 0.21 s | 0; 0 (largest 0) |

Times are the whole call. Today's route was faster here than the 20 to 54 s expected; the time by uuid does not include a render.

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the proposed rule: SAME and much faster, so go.

## Consequences / open questions

- The tool now writes directly when every value's range is known [stated: Jim, 2026-12-27, "Build it"]. A number key without a known range is still written in Develop, since Lightroom checks a value only there [handle: `docs\reports\phase8\S10.md`, run 1 against run 2].
- What run 1 did not cover is run 2, below.

# Run 2: the tool itself, on the cases run 1 left open

## Purpose

Does `lr_set_develop_settings`, writing directly, leave a photo as the same write through Develop does, in these cases?

| Case | The photo before the write |
|---|---|
| new | a raw just imported, never opened in Develop; no white balance in the settings |
| hdr | in HDR edit mode; the point curve goes to its HDR key |
| sky | with a computed Sky mask, darkened by 3 EV |
| mono | color; the write makes it black and white, with the profile Adobe Monochrome |
| opened | opened in Develop earlier; written through a dry run and its proposal |
| open | a JPEG, the photo shown in Develop at the write |

**Go rule** (proposed [inference]): **SAME** in all six: the pull request can merge. **DIFFERENT**: that case goes back through Develop, or Jim decides. **FAILED**: run again.

**Not covered:** Lightroom 15; brushes and one person's masks; a crop or key without a known range (still written in Develop); an edit by hand after the write.

## Harness

`npm run develop-write:probe`, changed: one route is the tool as an AI app calls it, the other the plugin's write through Develop. It stops when the plugin in Lightroom is older than this branch. The rest is as in run 1.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Open a separate PowerShell 7 window.
2. Put the new plugin and engine in place:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   ```
   ```powershell
   git fetch
   ```
   ```powershell
   git switch --detach origin/fix/fast-settings-write
   ```
3. In Lightroom: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin. When the Library shows, press G.
4. Run the check. Do not click in Lightroom until it says SAME, DIFFERENT or FAILED, and "put back: YES". That takes about six minutes [inference].
   ```powershell
   npm run develop-write:probe
   ```
5. Go back to the normal version:
   ```powershell
   git switch main
   ```
   ```powershell
   git pull
   ```
   ```powershell
   npm run build
   ```
6. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop and say "done".

### If something goes wrong

- If it says the plugin is older: File > Plug-in Manager, LrC-AVG, Reload Plug-in, then step 4 again.
- If it says "not connected": wait until the Library shows, press G, then step 4 again.
- If Lightroom asks whether to remove photos: click Remove. They are the check's own copies.
- If it says "put back: NO" or FAILED: go on with step 5 and say so.

## Expected

SAME in all six cases; directly about 1 s or less a photo, through Develop 13 s or more [inference: from run 1].

## Observed (Jim)

Jim ran it on 2026-12-27, 13:22 to 13:26 local, on LrC 16.1 with the plugin and engine of `754a6fd`. **Headline SAME, put back YES** [handle: `%TEMP%\LrC-AVG\develop-write-probe\run-2026-12-27T21-22-04-405Z\develop_write_probe.json`]. A start 22 s earlier found Lightroom still closed or starting and wrote nothing [handle: `run-2026-12-27T21-21-42-444Z`, the same folder].

- All five comparisons were the same in all six cases. No setting outside the ones written differed between the routes.
- All twelve photos were removed from the catalog.

## Numbers

| Case | Through Develop | Directly | Result |
|---|---|---|---|
| new | 21.3 s | 0.16 s | SAME, picture difference 0 |
| hdr | 18.4 s | 0.24 s | SAME, picture difference 0 |
| sky | 17.7 s | 0.26 s | SAME, picture difference 0 |
| mono | 18.5 s | 0.23 s | SAME, picture difference 0 |
| opened | 1.8 s | 0.29 s, dry run included | SAME, picture difference 0 |
| open | 5.2 s | 0.97 s | SAME, picture difference 0 |

Direct is the whole tool call; through Develop is the plugin's command alone. In "opened" the other photo was already the one shown in Develop, so that route had little to open.

## Verdict

Jim's. By the proposed rule: SAME in all six, so the pull request can merge.
