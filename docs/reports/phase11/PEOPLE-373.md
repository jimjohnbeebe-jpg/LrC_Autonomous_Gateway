---
report: PEOPLE-373
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# Distracting people found and removed, with proof (issue #373)

## Purpose

Does `lr_remove_people` remove the people Lightroom takes for distracting after the user's yes, does its picture show exactly what was altered, and does Lightroom work on as before afterwards?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and Jim answers y to the question. **No-go**, whatever else works, when Lightroom hangs or its memory keeps growing after a removal: the tool then does not ship.

## Harness

- `npm run parity:auto`, check `people` (`engine\src\devtools\parity\auto\people.ts`): a photo without people. A removal without a yes is refused; one with it says that nothing was removed. Lightroom must render right after it and 30 s later, and hold no more than 2 GB above its memory before. The check stops at the first sign of trouble. **Run it alone, last in a round, in a Lightroom started just before.**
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

Run 3, with these changes: not run yet.

## Numbers

Not run yet.

## Verdict

Jim's.

## Consequences / open questions

- Lightroom removes everybody it takes for distracting; single ones cannot be chosen through the SDK.
- Issue #373 asks for detection and removal as two steps. They are one command now, for the reason under "Observed"; the user is told before saying yes that the people cannot be shown, and the picture and the snapshot come after.
