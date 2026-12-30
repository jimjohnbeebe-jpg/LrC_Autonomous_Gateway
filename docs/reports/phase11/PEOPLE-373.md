---
report: PEOPLE-373
phase: "11"
status: observed
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# Distracting people found and removed, with proof (issue #373)

## Purpose

Does `lr_remove_people` remove the people Lightroom takes for distracting after the user's yes, does its picture show exactly what was altered, and does Lightroom work on as before afterwards?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and Jim answers y to the question. **No-go**, whatever else works, when Lightroom hangs after a removal: the tool then does not ship. (Until run 5 growing memory was a no-go too; that run showed it says nothing about a hang.)

## Harness

- `npm run parity:auto`, check `people` (`engine\src\devtools\parity\auto\people.ts`): a photo without people. A removal without a yes is refused; one with it says that nothing was removed. Lightroom must render right after it and 30 s later; its private memory is noted, without a limit. The check stops at the first sign of trouble. **Run it alone, last in a round, in a Lightroom started just before.**
- `npm run parity:session`, check `people` (`parity\session\people.ts`): a photo of Jim's with strangers in the background, in `D:\LrC-AVG-Checks-16\session-photos`, its name holding `people` or `strangers`. It needs the internet and generative AI allowed in Lightroom's Preferences.

## Pre-run findings (Claude)

- On a photo without people, detection returned nothing, raised nothing and changed nothing in 20 s [handle: `docs\reports\phase11\PARITY-PROBES\p12-people.json`, on PR #442, Lightroom 16.1]. The removal then says that nobody was found (run 2); what it says with generative AI off is [unverified], so the answer names the setting too.
- The SDK has no call that says whom Lightroom found [handle: `docs\sdk\sdk-16.1.json`, the names holding "DistractingPeople": two]. So the user cannot be shown them before the removal.
- How long a removal takes, and whether its callback runs, is [unverified]. The tool waits 60 s for a first sign and 150 s in all [inference: the figures].
- The proof uses the change map of issue #400 (PR #429) [handle: `engine\tests\people.test.ts` "proves what was altered"].

## Steps for Jim

The session script shows them one at a time.

## Observed

**Run 1**, 2026-12-28, Lightroom 16.1, f67e9d5, the first version, whose "find" left the Remove tool open in Distracting People [reported by the parity lead thread from `run-2026-12-28T16-36-36-441Z`]: FAILED. After "find", `export_preview` gave no answer in 60 s. The next check, another pull request's, then froze Lightroom: one core busy, memory past 10 GB. Lightroom came back by itself after 16.5 minutes, and Windows logged an NVIDIA driver error (event 153) in that second [reported by the parity lead thread, 2026-12-28 17:15 UTC]. So a stuck graphics job is likely [inference]; that the open part, or a detection still running, caused it is an [inference] too. "Nothing written" failed too, while `find` reported no change; the check compared settings as text then, in Lua's order of keys, which is not fixed.

Changed since: one command finds, removes, closes the part again and waits until Lightroom answers promptly; nothing is rendered before that, and when it does not happen the answer asks for a restart. Whether a detection can still run on after the part is closed is [unverified]: the SDK does not say when it ends.

**Run 2**, 2026-12-28, Lightroom 16.1, faf14ee [reported by the parity lead thread]: Lightroom did not freeze. FAILED on two points, and stopped before the two later renders, so whether Lightroom renders on after a removal is still open:

- With nobody in the photo, the removal raised "No distracting people spots are present for removal." after 26 s. The tool answered `failed` and put the photo back. It now answers `nothing_removed`.
- "No removal without a yes" was refused, but the settings differed: `FilterList` was missing before and an empty list after, and `Look` differed. The photo was a second old, so Lightroom was probably still filling it in [inference]. The check now makes a first change, takes it back, and reads "before" once the settings hold.

**Run 3**, 2026-12-28, Lightroom 16.1, 2ddc3b0, alone in a Lightroom started just before [reported by the parity lead thread from `run-2026-12-28T18-32-39-199Z`]: WORKED. With nobody in the photo the answer was `nothing_removed` after 33.3 s, and no setting changed; without a yes it was refused in 1.6 s; the renders after it took 1.8 and 1.7 s; Windows logged no new graphics driver error.

Its memory point said less than it claimed: it read the RAM in use from Windows' task list (2371 MB before, then 2693, 3396 and 3387). Lightroom's private memory, from the PC's own log with one reading every 30 s [reported by the parity lead thread]: 6.28 GB idle, 10.14 when the detection started, 12.46 about 2 s before it ended, 12.48 28 s after, 11.9 at the check's end, 11.65 later. So it rose 2.3 GB over the detection and then held, which fits a model loaded once [inference]; a short peak in between would not show. Other checks of the round reached about 18 GB, Enhance 25, without a freeze. The check now reads private memory and compares after with before, and later with right after.

**Run 4**, 2026-12-28, Lightroom 16.1, 937bde8, alone in a Lightroom started just before [reported by the parity lead thread from `run-2026-12-28T19-02-29-664Z`]: WORKED, all six steps, no restart asked for. With nobody in the photo: `nothing_removed` after 33 s, no setting changed, renders 1.6 to 1.7 s before and after. Private memory was 6,619 MB before the detection, 9,117 right after (+2,498, limit 5,000) and 9,112 half a minute later (-5, limit 1,000). The PC's own log, one reading every 5 s, levelled off at 8.9 GB and then stayed at 8.1 GB for 45 s.

**Run 5**, Jim's session, 2026-12-29, Lightroom 16.1, 1ba7527, a photo with strangers, three times (`run-2026-12-29T04-00-13`, `04-02-03`, `04-04-37`) [reported by the parity lead thread]:

- **The strangers were removed all three times**: `applied` after 37.4, 36.9 and 36.7 s, with the proof picture. Jim: "This seemed to work well, I was asked to run it three times and it looked successful even though it was marked as a fail." [stated]
- The check still said FAILED, on its memory limit of 5,000 MB alone: private memory rose by 8,203, 9,898 and 11,073 MB, to 21.6, 17.8 and 17.9 GB. The next render took 1.1 s and nothing froze. So growth does not tell a hang. The check now judges by whether Lightroom renders, only notes the memory, and asks Jim's question before the later renders.
- **The proof showed red specks over the whole picture**, also on the people in front, who were untouched. Measured on the saved pictures: three real areas of 30,457, 22,084 and 6,280 px, their longest sides 136 to 231 px, strength up to 1.00; and 89 specks, the largest 55 px (0.0037 % of the picture) and 13 px long, strength at most 0.20, with nothing in between. Their places repeat from run to run, so they look like Lightroom's own rendering [inference]. They also stretched the reported box to 0.97 x 0.86 of the frame; the real areas lie within x 0.64 to 1.00, y 0.37 to 0.60.
- A mark shorter than 1/80 of the long edge and weaker than 0.30 of the map's strength is now left out of the picture, the box and the protected boxes, and counted in `specks_left_out`. A mark as small but stronger stays, since it can be a small person [handle: `engine\tests\change-map.test.ts` "leaves faint specks out of a proof"]. On Jim's photo: run 6.
- No protected box was given, so its warning is still untried on real people.

**Run 6**, 2026-12-29, Lightroom 16.1 [reported by the parity lead thread, fcbc5d6 merged locally as 65102d05]: WORKED. The check without people took 84.6 s, its renders 1.9 s. On a fresh copy of the photo with strangers: `applied` after 42.8 s, 4.12 % changed, box x 0.64, y 0.37, w 0.36, h 0.23. The red lies only on the strangers; 297 specks (0.33 % of the picture) were left out, and nothing red is left on the three people in front. Renders took 0.65 s before, 1.16 s after and 1.11 s half a minute later. Private memory was 19,182, 20,374 and 20,115 MB. No protected box was given.

**Run 7**, Jim's second session, 2026-12-30, Lightroom 16.1, build 14d6a6cf [answers stated: Jim; figures reported by the parity lead thread]:

- **Check `people`: WORKED**, 44.8 s, 4.14 % changed, box x 0.6438, y 0.3664, w 0.3556, h 0.2259; 287 specks left out. Jim: y, red only where a person was. Private memory went from 11.4 to 18.5 GB, and Lightroom went on rendering.
- **By hand in Claude Desktop: all four answers y.** Claude asked first, named three people to protect, each with a box, and removed the strangers in 41.4 s, with a snapshot.
- **A false entry under `changed`:** temperature from nothing to 5350 and tint from nothing to 14. Lightroom gives a raw it has not opened in Develop no numbers for its white balance, and writes them out when it opens it [handle: `DEVELOP-309.md` "Run 1", `AI-PANELS-356.md` run 1]. That this is what happened here is an [inference]: the white balance mode was not saved. Every Develop tool now leaves the two out of `changed` when there was no number before and the mode was "As Shot" before and after; with any other mode they are still listed [handle: `engine\tests\develop-tools.test.ts` "does not list a white balance"].

**Run 8**, 2026-12-30, Lightroom 16.1, main df4497e with 71ffae8 [reported by the parity lead thread], the white balance part of check `session-2-372-373` (now `white-balance-373`): as expected. On a new raw, As Shot without numbers became As Shot with 4600 and 12 when Develop opened it, and `changed` listed only the seven tones.

## Numbers

On a photo without people: run 4 above. On one with strangers: runs 5 to 7. White balance: run 8.

## Verdict

Jim's.

## Consequences / open questions

- Lightroom removes everybody it takes for distracting; single ones cannot be chosen through the SDK.
- Issue #373 asks for detection and removal as two steps. They are one command now, for the reason under "Observed"; the user is told before saying yes that the people cannot be shown, and the picture and the snapshot come after.
