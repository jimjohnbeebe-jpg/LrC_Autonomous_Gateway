---
report: GREY-JPEG-424
phase: "11"
status: "Run 1 in Lightroom 16.1, 2026-12-29: five of six steps WORKED; the sixth is changed and has not run again"
authored_by: "Claude Code (Opus 5.6): purpose, harness, readings as reported, steps, 2026-12-29. Observed comes from a run in Lightroom. The verdict is Jim's."
date: 2026-12-29
---

# A JPEG with one grey channel (issue #424)

## Purpose

Every tool that edits refused a JPEG whose file holds one grey channel, with `PIPELINE_UNKNOWN` [handle: issue #424, comment of 2026-12-29 04:47 UTC]. Can it be edited?

**Go rule** (proposed [inference]): **go** when exposure and saturation read back, a session on it is put back exactly, and a temperature is refused with the reason and nothing written.

## Readings

Lightroom 16.1, 2026-12-29, one JPEG with one grey channel, never edited before [reported by the parity lead thread from the run on Jim's PC; the settings dump was not opened here]. It has 166 settings.

| Setting | On the photo |
|---|---|
| `Temperature`, `Tint`, `IncrementalTemperature`, `CameraProfile` | missing |
| `Saturation`, `Vibrance`, `GrayMixer*` | missing |
| `Exposure2012`, the HSL keys, `SplitToning*` | there, 0 |
| `ColorGrade*` | there, 0; `ColorGradeBlending` 50 |
| `ConvertToGrayscale` | there, false |

| Written | Read back | What else changed |
|---|---|---|
| `Exposure2012` 0.5 | 0.5 | nothing |
| `Saturation` 20, missing before | 20 | nothing |
| `ConvertToGrayscale` true | true | the eight `GrayMixer*` came, at 0; `Saturation` and the HSL keys went |

## What the engine does now

- **It reads such a photo as rendered, and grey:** no white balance key, no profile, and `ConvertToGrayscale` there [handle: `engine\src\params\pipeline.ts` `pipelineOf`]. The two pipelines differ only in white balance and profile [handle: `engine\src\params\canonical.ts` `RENDERED_PARAMS`]. Both are refused here, so a photo of another kind that read the same would not get a number of the wrong kind either.
- **Refused with the reason, `GREY_PHOTO`:** temperature, tint and a camera profile. In `lr_step` they stand under `refused` and the rest of the step is written.
- **A look** gives its tones. Its profile, white balance, colour sliders and, while the photo is not black and white, its B&W mixer are left out and named: `look_left_out` in the result of `lr_begin_session`, and a warning in the session's log.
- **A sync** leaves the same out, per photo, with the reason.
- **Saturation and vibrance** in `lr_step` are refused, as Lightroom shows no number to add to and the file has no colour. `lr_set_develop_settings` writes them.
- **Black and white** is `ConvertToGrayscale` through `lr_set_develop_settings`, not a profile. While that photo is open in Develop, Lightroom does not take it ("Observed"): the photo is put back, and the answer says to open another photo first. The tool does not switch the user's photo itself.
- `lr_get_active_photo_context` says it in `grey_note`.

## Harness

`npm run parity:auto`, check `grey-jpeg-424` (`engine\src\devtools\parity\auto\grey-jpeg-424.ts`). It asks nothing. It makes a grey JPEG from the fixture `20260907-_OZ80093.jpg`, imports it, and:

1. reads it as rendered and grey;
2. writes exposure 0.5 and saturation 20, and compares the picture before and after;
3. writes vibrance 10;
4. asks for a temperature: refused, and no setting changed;
5. opens a session, sets contrast, asks for a temperature and a profile, and puts the photo back;
6. asks for black and white while the photo is open in Develop: not taken, put back, and the answer says what helps;
7. opens another photo, turns black and white on, sets the blue of its mixer, and turns it off.

It removes both photos at the end. Without Lightroom its steps run in `engine\tests\grey-jpeg.test.ts`, on a simulated photo without the missing keys above.

## Steps

1. Lightroom Classic 16.1 open on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat` with this build's plugin loaded, and Claude Desktop quit.
2. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway; npm run parity:auto -- --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures --only grey-jpeg-424
   ```
3. Do not click in Lightroom until the window says WORKED (or FAILED).

### If something goes wrong

- If it says "Lightroom still runs an older plugin": File > Plug-in Manager, select LrC-AVG, click Reload Plug-in, click Done, then step 2 again.

## Observed

**Run 1**, Lightroom 16.1, 2026-12-29 [reported by the parity lead thread, `run-2026-12-29T05-44-18-849Z`, PR #480 at e5276b5c; the file was not opened here]: **FAILED, five of six steps WORKED**, 13.9 s.

- Read as rendered and grey, 166 settings. Exposure 0.5 and saturation 20 were set, the picture 13.15 of 255 apart. **Vibrance 10 was taken.** The temperature was refused with `GREY_PHOTO` and nothing was written. The session set contrast, refused a temperature and a profile, and was put back.
- **Black and white was not taken**: `ConvertToGrayscale` read back false, and the tool put the photo back. The cause, on fresh copies, one thing at a time [same report]:

| Photo | Situation | Black and white on |
|---|---|---|
| grey | new, not open in Develop | taken |
| grey | after exposure, saturation and vibrance, not open | taken |
| grey | open in Develop, no session before | **not taken** |
| grey | right after a session, so open in Develop | **not taken**, also 4 s later |
| grey | vibrance and a session before, then another photo opened | taken |
| colour | open in Develop | taken |
| colour | right after a session | taken |

Once taken it stayed (read for 5.6 s), and `GrayMixerBlue` 10 was taken.

Since then the answer names the way round it, and the check has step 6 for the refusal and step 7 with another photo open.

## Numbers

The readings above.

## Verdict

_Jim's._

## Consequences / open questions

- [unverified] until the check has run again: the new answer, and turning black and white off.
- Only a JPEG was read. That a grey TIFF, PNG or PSD lacks the same settings is an [inference]; one that does is treated the same.
- A preset or a look saved from a grey photo carries no profile.
