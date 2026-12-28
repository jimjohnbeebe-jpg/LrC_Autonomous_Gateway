---
report: AI-PANELS-356
phase: "11"
status: template
authored_by: "Claude Code (Opus 5.6): purpose, harness, steps, expected, 2026-12-27. Observed, Numbers and Verdict are blank: the probe has not been run."
date: 2026-12-27
---

# Reflection Removal, Raw Details and Super Resolution from the plugin (issues #356, #355)

## Purpose

Issue #356 adds `lr_set_reflection_removal`. It is built from the SDK reference alone, so what the calls do in Lightroom is [unverified]. Issue #355 asks for Raw Details and Super Resolution. Before a tool is planned for them, three things have to be known. No tool for them is built here.

1. **Reflection Removal:** does the panel read back what was set, for on, amount, quality and off? Does the tool do the same? When is the result finished?
2. **Combinations:** can Raw Details, Denoise and Super Resolution be on together, or does one switch another off?
3. **Super Resolution and sizes:** what happens to the photo's width and height, the crop keys, a radial mask and the preview? The engine crops, masks and measures with these numbers.

**Go rule** (PHASES.md has none for an issue check; proposed [inference]):

- **#356 go:** every line of the part "tool" is as expected, and the picture with Reflection Removal differs from the one without. If the signals went quiet before the picture was finished, the tool text has to say how long to wait.
- **#355:** the answers decide the design. Crop keys, masks and preview unchanged: a tool can be planned as Denoise's was. One of them changed: the crop and mask code comes first.

## Harness

`npm run ai-panels:probe` (`engine\src\devtools\ai-panels-probe-cli.ts`, `ai-panels-probe.ts`, `ai-panels-cases.ts`; tests in `engine\tests\ai-panels-probe.test.ts`). It asks nothing. It runs only on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`, and needs Lightroom 15.3 or later and the plugin of the same build. The plugin's part is a spike command, `enhance_probe` (`plugin\LrC-AVG.lrplugin\EnhanceProbe.lua`), which no tool uses.

It imports five copies of three fixture photos, and removes them again with their files:

| Part | Photo | What is done |
|---|---|---|
| reflection | `20260110-_Z8A0173.NEF`, trees reflected in water [handle: the file's embedded preview, looked at by Claude Code 2026-12-27] | one panel call at a time: on, amount, quality, off |
| tool | a second copy of it, and `20260907-_OZ80093.jpg` | `lr_set_reflection_removal`, six calls, one on the first copy (off) right after the photo that has it on, and one on the JPEG |
| combine | `20260906-_OZ80005.NEF` | Raw Details, then Denoise 50, then Super Resolution, then off in the reverse order |
| size | a second copy of it, cropped, with one radial mask | sizes and mask before Super Resolution, with it, and after it is off |

After each panel call it reads both panels, `ai_status` (the lock and the AI edits) and the stored settings every half second, and notes when each changed. "Finished" is when none of them changed for 5 s, 3 minutes at most. Then it renders the photo twice, 10 s apart. Two different pictures say that Lightroom was still computing after its signals went quiet. "Same picture" uses the limits of [MASK-COPY-324.md](MASK-COPY-324.md). All these figures are [inference].

WORKED means that every part ran to its end and the tool did as asked. A line marked DIFFERENT is an answer that is not the one predicted below; it does not make the run FAILED, except in the part "tool".

**Not covered:** a photo taken through a window (the fixtures have none), a negative amount, Lightroom 14.5 to 15.2, a virtual copy, and what sync, looks and presets do with these edits.

## Pre-run findings (Claude Code)

- Reflection Removal has a toggle, two setters and a state with `checkboxState`, `amount`, `quality`, `enabled` and `isSupported`, all first in 14.5; amount -100 to 100, default 100; quality `preview`, `standard` or `best`, default `preview` [handle: SDK 16.1 `API Reference\modules\LrDevelopController.html`, lines 758, 781, 1195, 2683-2695].
- `setEnhance` takes `denoise`, `rawDetails` or `superRes`, first in 15.3 [handle: the same page, line 2179]. The reference does not say whether they combine, or when a result is finished.
- The note in `Needs.lua` that `setEnhance` is not documented, which #355 asks to correct, was already corrected in PR #388: it says 15.3 [handle: `git log -S"15.3 documented" -- plugin/LrC-AVG.lrplugin/Needs.lua` gives `6cef775`]. This change adds the reflection calls and the spike to that list.
- Against a made-up Lightroom that behaves as predicted, all parts run to their end with no line DIFFERENT; with a crop key moved, an edit switched off by another, an unfinished picture, a tool that only toggles, or a refused call, the lines and the headline say so [handle: `engine\tests\ai-panels-probe.test.ts`]. This says nothing about Lightroom itself.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Open a separate PowerShell 7 window, not the terminal inside Claude.
2. Put the new plugin and engine in place:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   ```
   ```powershell
   git fetch
   ```
   ```powershell
   git switch --detach origin/phase-11/ai-panels-356-355
   ```
3. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin. When the Library shows, press G.
4. Run the probe. Do not click in Lightroom until PowerShell says "AI panels probe: WORKED" (or FAILED) and "put back: YES". That takes about 20 minutes [inference]. Lightroom goes to Develop by itself.
   ```powershell
   npm run ai-panels:probe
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
6. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "the open catalog is ...": do steps 3 and 4 again.
- If it says "not connected": wait until Lightroom shows its Library, press G, then do step 4 again.
- If it says "the plugin loaded in Lightroom is older than this probe": File > Plug-in Manager, select LrC-AVG, click Reload Plug-in under Plug-in Author Tools, click Done, then do step 4 again. If it says so a second time, do step 5 and say so to Claude Code: Lightroom loads the plugin from another folder.
- If Lightroom shows the window "AI Updates Recommended": click Export.
- If Lightroom asks whether to remove the photos: click Remove. They are the probe's own copies.
- If it says "put back: NO" or "FAILED": go on with step 5 and say so to Claude Code.

## Expected

Written before any run. Every line is [inference] unless it names a source.

| Part | Step | Expected |
|---|---|---|
| reflection | read | `isSupported` true, `checkboxState` not true |
| reflection | on 100 preview; amount 40; quality standard; quality best | the panel reads exactly that, the stored settings change, the picture differs from the one before |
| reflection | off | `checkboxState` false, the picture as before Reflection Removal |
| reflection | each step, finished | the signals go quiet within 3 minutes and the picture no longer changes |
| tool | on 60 standard; the same again; amount 30; 50 and preview at once; off; off again | applied, unchanged, applied, applied, applied, unchanged; the panel after each as asked |
| tool | another photo that is off, right after one that is on | unchanged, and read as off: the panel no longer describes the photo before |
| tool | the JPEG | not predicted, recorded |
| combine | each of the six steps | the edit switched reads so, the other two stay as they were |
| size | Super Resolution on: full-size export | twice as wide and twice as high |
| size | width and height in the catalog | twice as large |
| size | crop keys, mask as stored, preview size, mask in the picture | unchanged |
| size | a new mask, a new crop | land where they are put; the preview has the crop's shape |
| size | Super Resolution off | sizes and crop as before it |

## Observed (Jim)

_Blank until the run._

## Numbers

_Blank until the run._

| Step | Panel shows it after | Settings stored after | Last signal after | Picture held |
|---|---|---|---|---|
| | | | | |

| Size | Before | With Super Resolution | After it is off |
|---|---|---|---|
| Catalog width x height | | | |
| Cropped | | | |
| Full-size export | | | |
| Preview | | | |

## Verdict

_Jim's, after the run._

## Consequences / open questions

- Until the run, `lr_set_reflection_removal` is [unverified] in Lightroom; the README says it is not yet tried.
- Which stored setting holds Reflection Removal is [unverified]; the run's `settings_changed` names it. The tool only checks that the stored settings changed.
- Whether `enabled` false means that Lightroom would refuse the change is [unverified]; the tool reports it and does not act on it.
- #355 stays open; its design waits for these answers.
