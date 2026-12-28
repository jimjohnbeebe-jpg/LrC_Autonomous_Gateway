---
report: PEOPLE-373
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# Distracting people found and removed, with proof (issue #373)

## Purpose

Does `lr_remove_people` leave the photo open with the people Lightroom marked, does it remove them after the user's yes, and does its picture show exactly what was altered?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and Jim answers y to both questions.

## Harness

- `npm run parity:auto`, check `people` (`engine\src\devtools\parity\auto\people.ts`): a photo without people. Nothing is written by the search, a removal without a yes is refused, and one with it says that nothing was removed.
- `npm run parity:session`, check `people` (`parity\session\people.ts`): a photo of Jim's with strangers in the background, in `D:\LrC-AVG-Checks-16\session-photos`, its name holding `people` or `strangers`. It needs the internet and generative AI allowed in Lightroom's Preferences.

## Pre-run findings (Claude)

- On a photo without people, detection returned nothing, raised nothing and changed nothing in 20 s [handle: `docs\reports\phase11\PARITY-PROBES\p12-people.json`, on PR #442, Lightroom 16.1]. So the tool cannot tell "nobody found" from "generative AI is off": its answer names both, and the setting.
- The SDK has no call that says whom Lightroom found [handle: `docs\sdk\sdk-16.1.json`, the names holding "DistractingPeople": two]. The user sees them marked in Lightroom.
- How long a removal takes, and whether its callback runs, is [unverified]. The tool waits 60 s for a first sign and 150 s in all [inference: the figures].
- The proof uses the change map of issue #400 (PR #429) [handle: `engine\tests\people.test.ts` "proves what was altered"].

## Steps for Jim

The session script shows them one at a time.

## Observed

Not run yet.

## Numbers

Not run yet.

## Verdict

Jim's.

## Consequences / open questions

- Lightroom removes everybody it marked; single ones cannot be chosen through the SDK.
