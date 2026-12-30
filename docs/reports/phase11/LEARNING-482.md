---
report: LEARNING-482
phase: "11"
status: template
authored_by: "Claude (project thread \"Build photographer memory and evaluation\"): purpose, harness, design, pre-run findings. Observed: empty until a run in Lightroom."
date: 2026-12-30
---

# Memory that learns from your slider corrections (issue #482, step M2)

## Purpose

In Lightroom: after five accepted edits in which the same slider was lowered by hand, does the engine propose a starting offset with its numbers, learn it only on a yes, start the next edit of that kind from it, list it, and forget it on request?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is ok and Jim answers yes to the session question below.

## Harness

`npm run edit:check -- learning --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\edit-check-cli.ts`, steps in `edit-check-learning.ts`). It asks nothing, needs Lightroom 16 with this build's plugin on a catalog marked by `npm run catalog:throwaway`, and Claude Desktop quit. It imports a copy of one raw and leaves it there, as the five accepted edits made it. The memory is a temp folder of the run's own, never the user's `Documents\LrC-AVG\memory`. The hand on the slider is a write through the bridge past the session, as in `USER-MOVES-379.md`.

| Step | ok when |
|---|---|
| Five edits with the look `portrait_natural_light`: a pass that raises Vibrance by 6, Vibrance lowered by 8 behind the session, a pass that sees it, accept | each move is seen; only the fifth `lr_end_session` carries `memory_proposals`, one proposal for Vibrance at -4, for this look only, with "5 of the last 5", "usually by about 8" and "4 lower than the look does, so +1 instead of +5" in its words |
| `lr_review_memory`, and `accept` without `confirmed` | the proposal is listed, nothing is learned, the accept is refused with NOT_CONFIRMED |
| `accept` with `confirmed: true`, a dry run, then a real `lr_begin_session`, reverted | the dry run's Vibrance is 4 lower than before the yes; the begin result names it in `learned`; Lightroom's Vibrance is the dry run's value; the revert puts Vibrance back |
| `lr_review_memory`, then `forget` with `confirmed: true` | it is listed with "Vibrance starts 4 lower than the look does"; after the forget nothing is learned, nothing is proposed again from the same edits, and the dry run is as before the yes |

Results: `%TEMP%\LrC-AVG\edit-check\learning-<time>\edit_check.json`.

**For the test session**: after the check, in a chat, Jim edits five photos of one kind and moves the same slider the same way by hand in each. "Did Claude tell you what it noticed, with the numbers, and ask? After your yes, did the next edit start from it and did Claude say so?"

**Not covered**: whether a model reports the proposal and leaves the learned start alone during its passes (the session question); Variants mode in Lightroom; a rendered file; the thresholds' fit to real editing.

## Design

- **The engine counts, no model does** (`engine\src\memory\tendencies.ts`): the net move of each slider the user made on the photo the edit kept, in the edits the user kept. A tendency is one direction in at least 70% of the last such edits of one kind, at least 5 and at most 20; the offset is half the median move. The kind proposed is the narrowest the edits cover: one look, a category only when two of its looks show it, every edit only when two categories do. Edits of an engine before 1.11.0 are not counted unless their line holds a move. The figures are starting values [inference: from the plan on issue #482, not measured].
- **Nothing changes without a yes** (`engine\src\memory\learned.ts`, `lr_review_memory` `accept` with `confirmed: true`).
- **A start, not a lock**: the offset is added at pass 0 like a look's prior, within the slider's range (`engine\src\session\pass0.ts`); the user can still move the slider. With no look pass 0 writes nothing, and the AI is told to aim for it.
- **Feedback**: edits that started from a learned preference are counted apart and can propose an adjustment; edits from before the last decision on a slider are not counted again.

## Pre-run findings (Claude)

- The counting, the kinds of edit, Variants mode, the decisions and the feedback rule [handle: `engine\tests\memory-learned.test.ts`, "Tests 10 passed (10)", against the simulated Lightroom, 2026-12-30].
- The steps above pass on the simulator [handle: `engine\tests\edit-check-learning.test.ts`, "Tests 1 passed (1)", 2026-12-30].
- Nothing was run in Lightroom [unverified].

## Observed

### Run 1 (2026-12-30, Lightroom 16.1, PR 493 at a126e2a): WORKED, with three things to fix

As the lead parity session reported it from Jim's PC; the result file was not opened here. `edit:check learning`: 4 of 4. The proposal came on the fifth edit only; the start went from 20 to 16 after the yes, in the plan and in Lightroom, and back to 20 after forget; nothing without a yes. Three chats (Claude Code, Opus 5.5, a memory folder of their own): it asked with the numbers, waited for the yes, the next portrait edit started at 1 instead of 5 and said so, a landscape got nothing.

Found and fixed after it: five edits with one look were proposed for every raw edit; 253 sessions from logs of versions that recorded no slider moves counted as "not corrected"; the wording ("at the median", "-4", "accepted", "pass 0").

### Run 2 (2026-12-30, Lightroom 16.1, PR 493 at b051cab): WORKED, with one thing to fix

As the lead parity session reported it. `edit:check learning`: 4 of 4 (20, 16, 20). In chats: the proposal was for the one look, in plain words; after "No, I don't want that" nothing was learned and the next two edits did not ask; after a yes the next edit started at +1 instead of +5 and said so. On a copy of Jim's logs all 253 old sessions (0.6.0 to 1.10.0, none holding a move) were left out, and the proposal came at the fifth corrected edit, with and without a look.

Found and fixed after it: a no to Vibrance for the portrait look also discarded the Vibrance corrections of every other look. A decision now reaches its own kind of edit and the kinds within it only [handle: `engine\tests\memory-learned.test.ts` "a decision reaches its own kind and the kinds within it, no further"].

Not tried in either run: a real hand on the slider, Claude Desktop, a "no" in a chat, an adjustment after more corrections.

## Numbers

## Verdict

## Consequences / open questions

- Whether 5 edits, 70% and half the median fit real editing is open until there is data from real sessions [unverified].
