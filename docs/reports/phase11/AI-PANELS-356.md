---
report: AI-PANELS-356
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6), 2026-12-27: purpose, harness, steps, expected; runs 1 and 2 carried in from the saved results of Jim's runs. The verdict is Jim's."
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

## Steps for Jim (run 1)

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

## Expected (run 1)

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

## Observed (Jim), run 1

Jim ran it on 2026-12-27, 17:22 to about 17:30 local, on Lightroom Classic 16.1 with plugin and engine 1.10.0, on a build of the four open pull requests together (`386fd84`). **Headline FAILED: the tool did not do as asked in 7 steps, 9 answers differ from the prediction. Put back YES** [handle: `%TEMP%\LrC-AVG\ai-panels-probe\run-2026-12-28T01-22-00-212Z\ai_panels_probe.json`, with the pictures beside it]. Every part ran to its end.

**Reflection Removal through the panel**

- The panel's state could not be read, once, on the raws or on the JPEG. The probe did not keep whether the call gave nothing or raised an error.
- "On", both quality changes and "off" worked: the picture changed each time, and after "off" it was the picture from before.
- **The amount did nothing:** the picture at 40 is the picture at 100, pixel for pixel.
- The change showed in the stored settings later than the probe waited. It called "on" finished at once, while the settings held no Reflection Removal yet; they did when the next step began.
- Reflection Removal is stored as a filter named "Reflections" in `FilterList`.

**The tool**

- `lr_set_reflection_removal` skipped the photo in all seven steps and on the JPEG, after about 8.6 s each, because it could not read the panel. It changed nothing.
- Its first answer listed a temperature and a tint as changed on a photo it had skipped. Lightroom had filled these in when the new photo was first opened in Develop.

**Raw Details, Denoise and Super Resolution (#355)**

- Raw Details went on in 3.7 s and off in 1.6 s.
- Denoise can go on top of Raw Details (12.9 s) and then takes its place. With Denoise off, Raw Details is back.
- Super Resolution and Denoise exclude each other. Lightroom answered "toggleEnhance: superRes - Currently unavailable when Denoise is selected."
- Super Resolution went on in 14.9 s. The full-size export became twice as wide and high; the cropped size went from 7018 x 4678 to 14035 x 9357. The catalog's width and height stayed 8256 x 5504.
- Crop, stored mask, preview size and the mask's place in the picture did not change. A new mask and a new crop landed where they were put. "Off" put the sizes back.
- On the JPEG, Raw Details is "not compatible with this photo format"; Super Resolution and Denoise read as enabled.

## Numbers

Run 1, pictures 1024 px wide, difference 0 to 255 over all pixels [handle: the run's `reflection-*.jpg`, compared with `sharp` by Claude Code, 2026-12-27]:

| Step | Against | Mean difference | Largest |
|---|---|---|---|
| On, 100, preview | before | 2.566 | 69 |
| Amount 40 | the step before | 0 | 0 |
| Quality standard | the step before | 1.774 | 55 |
| Quality best | the step before | 1.132 | 30 |
| Off | before | 0 | 0 |

| Size | Before | With Super Resolution | After it is off |
|---|---|---|---|
| Catalog width x height | 8256 x 5504 | 8256 x 5504 | 8256 x 5504 |
| Cropped | 7018 x 4678 | 14035 x 9357 | 7018 x 4678 |
| Full-size export | as cropped | twice as wide and high | as before |

# Run 2: Reflection Removal again, with its panel open

## Purpose

Does `lr_set_reflection_removal` work when it first opens the Remove tool at Reflection Removal?

Another project does that before it reads this panel, and trusts a change only once the stored settings hold it; it read an amount of 40 as 0.4 in the stored filter, and waited 17.6 s for "on" [upstream claim: https://github.com/fadedDexofan/lightroom-agent at `4c0906b` (MIT), `plugin\LightroomAgent.lrplugin\spots\HandlerRemovePanel.lua`, `RemoveTool.lua`, `CLAUDE.md`, on 16.0.1]. That the closed panel is the cause here is [inference]; run 2 tests it.

**Go rule** (proposed [inference]): as in run 1 for #356. The first line, read with the panel closed, now keeps the reason.

## Harness

`npm run ai-panels:probe -- --reflection`: only the parts "reflection" and "tool", about 10 minutes [inference]. Changed since run 1:

- The tool opens the panel, compares it with the stored settings, waits for each change until both agree, and puts back the Develop tool that was open.
- The probe opens the panel first, waits up to a minute for a change to show, and compares each picture with the one before it as well.
- A photo that was skipped no longer lists changes.

## Expected

| Part | Step | Expected |
|---|---|---|
| reflection | read, panel closed | not predicted; the reason is recorded |
| reflection | read, panel open | supported, and off |
| reflection | on 100 preview; amount 40; quality standard; quality best; off | the panel reads it, the stored settings hold it, and each picture differs from the one before |
| reflection | off | the picture as before Reflection Removal |
| tool | the same lines as in run 1 | the same as in run 1 |

If the panel still cannot be read when it is open, the tool cannot be built this way: it then leaves this pull request, and the probe stays.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Open a separate PowerShell 7 window, not the terminal inside Claude.
2. Put the build in place that Claude Code names, then restart Lightroom Classic on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`.
3. Run the probe. Do not click in Lightroom until PowerShell says "AI panels probe: WORKED" (or FAILED) and "put back: YES".
   ```powershell
   npm run ai-panels:probe -- --reflection
   ```
4. Say "done".

## Observed (Jim)

Jim ran it on 2026-12-27, 18:13 to 18:18 local, on Lightroom Classic 16.1 with plugin and engine 1.10.0, on the combined test build `b542797` (from the main folder's git reflog; the result file records no commit). **Headline WORKED: every case ran to its end, all predictions held. Put back YES** [handle: `%TEMP%\LrC-AVG\ai-panels-probe\run-2026-12-28T02-13-06-717Z\ai_panels_probe.json`].

**Through the panel**

- **Closed, it cannot be read:** "this operation can be executed only when Remove-tool is opened in Develop module". Open, it read supported and off.
- On at 100, amount 40, quality standard, quality best and off: the panel and the stored settings held each one, and each picture differed from the one before. A second picture 10 s later was the same each time. After "off" it was the picture from before.
- The amount now works. The only stored setting that changed was `FilterList`.

**The tool**

| Call | Status | Time |
|---|---|---|
| Raw A: on, 60, standard | applied | 23.8 s |
| Raw A: the same again | unchanged | 4.6 s |
| Raw A: amount 30 | applied | 11.8 s |
| Raw A: 50, preview | applied | 22.2 s |
| Raw B: off, right after A | unchanged, read as off | 4.6 s |
| Raw A: off | applied | 11.1 s |
| Raw A: off again | unchanged | 4.5 s |
| JPEG: on (not predicted) | applied, 100, preview | 16.3 s |

Each applied call made a snapshot first. No photo was skipped or put back, so what the tool does with a photo Lightroom does not support is tested without Lightroom only [handle: `engine\tests\reflection.test.ts`]. The first call also listed the temperature and tint that Lightroom fills in when it first opens a photo in Develop, as in run 1.

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

_Jim's._ Suggested by the go rule: #356 go, from run 2; #355, from run 1, a tool can be planned as Denoise's was, since crop keys, masks and preview did not change.

## Consequences / open questions

- `lr_set_reflection_removal` works on Lightroom 16.1 on a raw and a JPEG (run 2).
- A tool for #355 must name the choice between Super Resolution and Denoise, and must not take the photo's size from the catalog's width and height while Super Resolution is on.
- Issue #424, on Lightroom 16.1, 2026-12-29 [reported by the parity lead thread, in that issue's comment of 04:47 UTC]: applied on a photo through a window (32 s) and at -50 (21 s), and on a virtual copy, a phone HEIC, a small JPEG and a CMYK TIFF. Two faults came out, both fixed since:
  - On a photo without it, `before` showed the amount and quality of the photo treated last. It now says only that it is off [handle: `plugin\spec\Reflection_spec.lua` "turns it on with Adobe's defaults"].
  - -50 is stored as 0.5, without a minus, and the filter's two images change places. The panel now gives the sign and the stored number only the size [handle: same file, "tells -50 from 50"].
- **The fixes WORKED in Lightroom 16.1**, 2026-12-29 [reported by the parity lead thread, PR #478 at 6e7b3b5c]: on the window photo 50 was applied (before: off, with no amount or quality; 30 s), then -50 (before: 50; 20 s), and -50 again was unchanged (9 s). Off, on a photo never treated, was unchanged with no amount or quality, although another photo had just had -50.
- How the filter stores the sign, read on that one photo [same report]: `BlendParams` is "32768/32768" at 100 and "536870912/1073741824" (0.5) at -50. At -50 the two images in `ColorVariations` change places: the one whose `MapPolynomial` has the smaller slope comes first. That their order is the sign is an [inference]; the engine does not read it, the panel gives the sign.
- **No visible effect on the window photo.** Jim, in the second session, 2026-12-30, Lightroom 16.1: "Images look identical with the same reflections" [stated: Jim]. The setting was stored, and 48 % of the picture had changed a little at 100 [handle: issue #424, comment of 2026-12-29 04:47 UTC]. So `applied` says that the setting is stored, not that a reflection is gone. The tool text now tells the AI to compare the photo before and after and to say so when nothing changed. One photo; whether Lightroom does better on another is [unverified].
- Still open there: Lightroom 14.5 to 15.2, and a photo Lightroom calls unsupported.
- The tool for #355 is planned in issue #422; #355 is closed.
