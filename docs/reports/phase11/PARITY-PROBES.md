---
report: PARITY-PROBES
phase: "11"
status: observed
authored_by: "Claude Code, 2026-12-28: everything; the runs were made by script on Jim's PC, with nobody at Lightroom. P9, P11 and one question of P2 wait for Jim."
date: 2026-12-28
---

# What the parity work needs to know from Lightroom 16.1

## Purpose

Several issues cannot be built before Lightroom has answered a question the SDK reference leaves open. Each probe asks one. It ships no feature. There is no go rule: a "no" is an answer too.

## Harness

`npm run parity:probes` (`engine\src\devtools\parity\probes\`, one file each; [`docs\DEVELOPMENT.md`](../../DEVELOPMENT.md), "The parity runner"). The plugin's part is a spike command, `parity_probe` (`plugin\LrC-AVG.lrplugin\ParityProbe.lua`), which no tool uses. It ran on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`, on imported copies of `fixtures\20260906-_OZ80005.NEF` and `fixtures\20260907-_OZ80093.jpg`, which it removed again.

The handle of every line in "Observed" is the probe's file in [`PARITY-PROBES\`](PARITY-PROBES/), which names the run and the build.

## Observed (by script)

| Probe | Question | Answer | File |
|---|---|---|---|
| P1 | Can a script make a depth map for a depth range mask? (#361) | **No way found**, four routes tried | `p01-depth-mask.json` |
| P2 | What does `ReshapeAmount` do? (#383) | It is the slider Projection (Transform panel); it bends the whole picture and leaves empty corners | `p02-reshape.json` |
| P3 | What moves when HDR is turned on? (#360) | `HDREditMode` and four extended curves, nothing else | `p03-hdr-settings.json` |
| P4 | JPEG XL and AVIF exports? (#282) | **Yes, both**, with their own quality keys | `p04-jxl-avif.json` |
| P5 | What does Edit in Photoshop do? (#398) | **No dialog for a raw**; the saved copy comes back as a photo of its own, not stacked | [`PHOTOSHOP-398.md`](PHOTOSHOP-398.md) |
| P6 | Does each virtual copy export its own XMP? (#399) | **Yes** | `p06-copy-xmp.json` |
| P7 | GPS altitude and direction, IPTC fields? (#352, #359) | **All can be written**; clearing differs | `p07-gps-iptc.json` |
| P8 | Does a copy inherit a lock, can Undo remove one? (#403) | It inherits it; Undo removes it only when written in the normal gate | `p08-lock-copy-undo.json` |
| P9 | How is a mask's Glow stored? | `LocalGlow`, a share of 1: 0.24088 after Jim dragged it, 2026-12-29 | `MASK-AMOUNT-426.md` |
| P10 | Does pushing one mask on a copy show its shape? (#400) | **Yes**, for the 10 kinds tried | `p10-xray-copy.json` |
| P11 | How far is one unit when moving a spot? (#372) | 1/2088 of the width, about 1/1393 of the height; the source stays, 2026-12-29 | `SPOTS-372.md` |
| P12 | What does people detection report? (#373) | Nothing on a photo without people; the rest is not measured | `p12-people.json` |
| P13 | Does the filmstrip list leave out filtered photos? (#370, #375) | **Yes** | `p13-filmstrip.json` |

P14, how often the slider observer is called (#379), was dropped: #379 is built without an observer.

### P1, depth map

- The near band (0 to 0.4) and the far band (0.6 to 1), darkened by 4 EV, changed no part of the picture on any route: the mask written and `updateAISettings` called; after `createNewMask`; after Lens Blur; after Lens Blur with the photo open in Develop.
- Lens Blur stored `DepthMapInfo`, and it was gone after Lens Blur was turned off.
- `LuminanceDepthSampleInfo` was filled in when the mask was written while the photo was open in Develop, with and without Lens Blur, although the mask selected nothing. So the field does not tell that there is a depth map.
- `createNewMask("rangeMask", …)` made no mask, for `"depth"` and also for `"luminance"`, the control. So that route says nothing about depth.
- **Not tested:** a photo that carries its own depth, such as a phone portrait. None of the fixtures does. The probe therefore has no example of a depth mask that does show, and which end is near stays [unverified].

### P2, ReshapeAmount

- At 100, the frame's edges bow outward and the corners are left white, more on the wide-angle JPEG than on the raw. 50 lies between.
- No other setting moved, `CropLeft` and the other crop keys included. A crop set before it kept its values.
- A radial mask kept its place in the frame within 2 % (overlap 0.98 at 0 and 100).
- **The slider is Projection, in the Transform panel**, not in Lens Corrections [stated: Jim, 2026-12-29, test session on 1ba7527: "Projection"].

### P3, HDR

- Turning it on added `ExtendedToneCurvePV2012` and its Red, Green and Blue forms, equal to the photo's own curves. Exposure, highlights, vibrance, curve and crop stayed. The same on the raw and the JPEG. Masks were not part of this probe.
- Turning it off removed the four, and the picture was identical to the one before (difference 0).
- Ranges with HDR on: `HDRMaxValue` 1 to 8; `SDRBlend`, `SDRBrightness`, `SDRClarity`, `SDRContrast`, `SDRHighlights`, `SDRShadows`, `SDRWhites` -100 to 100. Each of the seven kept a written 30, also after HDR was turned off.
- The sRGB JPEG the engine measures changes when HDR goes on: mean difference 15 of 255 on the raw, 19 on the JPEG.

### P4, JPEG XL and AVIF

At 1600 px on the long edge:

| Settings | JPEG XL, bytes | AVIF, bytes |
|---|---|---|
| `LR_format` only | 284,862 | 367,994 |
| quality 0.3 | 100,117 | 111,515 |
| quality 0.95 | 630,511 | 687,324 |
| `LR_jpeg_quality` 0.3 (ignored) | 284,862 | 367,994 |
| `LR_jxl_losslessQuality` true | 6,178,996 | |

- The quality keys are `LR_jxl_quality` and `LR_avif_quality`, 0 to 1. The SDK guide does not name them: they come from Lightroom's own preferences file (`AgExport_jxl_quality`, …).
- `LR_export_bitDepth` 8 changed the JXL (639,151 bytes at 0.95); 16 gave the size of leaving it out.
- `LR_export_colorSpace` "DisplayP3" reaches the AVIF: its color tag has primaries 12, against 1 for sRGB [handle: the `colr` box of the five files, read with Node, 2026-12-28]. In the JXL it was not checked.
- `sharp` reads the AVIF (10 bit) and cannot open JPEG XL, so a JXL can be checked only by its first bytes and size.

### P6, copies exported as Original

- The photo at +0.25 EV and two copies at +1.00 and -1.50: each XMP held its own value, exported one by one and all in one export, where `-2` and `-3` are added to the names.
- The copy with a sky mask also got an `.acr` file, and the mask in its XMP.
- The copy's name is not in the XMP.
- The photo's raw file did not change. It had no sidecar, so whether an existing one is left alone was not tested.

### P7, GPS and IPTC

- `gpsAltitude` 123.5 and -12.25 and `gpsImgDirection` 271.1234 read back as written, also before the photo had a position. A direction of 400 was stored too: Lightroom does not check it.
- Both stay when the position is moved and when it is cleared. `nil` clears them.
- 28 IPTC text fields read back as written. `dateCreated` came back as the same time with `.000`. `copyrightState` took "copyrighted".
- **`nil` stores the word "nil"** in every one of these text fields and in `dateCreated`. An empty text clears them all. `copyrightState` refuses `nil`.

### P8, the lock

An existing plugin field, `avgLook`, stood in for the lock.

| Written in | After Undo | On a new copy |
|---|---|---|
| `withWriteAccessDo` | the lock is gone | inherited |
| `withPrivateWriteAccessDo` | the lock stays; the step before it was undone | inherited |

Clearing it on the copy left the photo's own. A lock set by hand in the Metadata panel was not tested.

### P10, one mask's shape from a copy

- Linear, radial, luminance, color range, brush, sky, landscape sky, mountains, natural ground, vegetation: the push on the copy gave the same picture as on the photo (difference 0, overlap 1), in 1.7 to 1.9 s for two writes and a render.
- An untouched copy rendered the same as the photo (difference 0).
- Subject and background did not compute on this landscape. People, objects, the other landscape kinds and depth were not tried.

### P12, people

On a photo without people, `detectDistractingPeople()` returned nothing, raised nothing, and no setting, spot or AI status changed within 20 s. A photo with strangers, and generative AI turned off, were not tested.

### P13, the filmstrip

With one photo selected and the folder open, `getMultipleSelectedOrAllPhotos()` gave all 5 photos without a filter and the 2 rated ones with "4 stars or more". `getCurrentViewFilter()` read the filter, and it was put back the same.

## Consequences

- **#361:** do not build on a generated depth map. A depth mask needs a photo with its own depth, and a script cannot tell from `LuminanceDepthSampleInfo`.
- **#360:** a session takes a new baseline after HDR is switched.
- **#282:** can be built; JXL files are checked by type and size.
- **#359, #352:** clear text fields with an empty text, GPS fields with `nil`; check the direction's range ourselves; clear altitude and direction with the position.
- **#403:** write the lock with `withPrivateWriteAccessDo`, and decide whether a new copy should keep it.
- **#400:** the X-ray can use a virtual copy.
- **#383:** treat `ReshapeAmount` as geometry: it leaves empty corners that a crop has to cover.

## Open, for Jim's session

`npm run parity:session` asks these first: which slider `ReshapeAmount` is (P2, answered 2026-12-29), Edit in Photoshop (P5), a mask's Glow (P9), one spot (P11). P12 needs a photo with strangers in `D:\LrC-AVG-Checks-16\session-photos`, with "people" or "strangers" in its name.
