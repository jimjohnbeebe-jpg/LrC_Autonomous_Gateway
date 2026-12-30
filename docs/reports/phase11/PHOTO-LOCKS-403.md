---
report: PHOTO-LOCKS-403
phase: "11"
status: "automatic check WORKED on 2026-12-28; Jim's part and verdict open"
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed and Verdict wait for the run and for Jim."
date: 2026-12-28
---

# Photo locks (issue #403)

## Purpose

1. Does the plugin refuse every tool and every bare command that would change a locked photo, with nothing changed?
2. Is a virtual copy LrC-AVG makes of a locked photo unlocked, and does the photo itself stay locked?
3. Does Lightroom's Undo, run by `lr_undo_last_step`, leave a lock alone: one the AI set, and one the user set in the panel?
4. Can the user lock and unlock in the Metadata panel, one photo and several, and does the plugin see it?

**Go rule** (proposed [inference]): **go** when every step of the three runs is as expected and Jim answers the questions below with yes.

## What was built

- **Who may unlock:** the AI can lock a photo, only the user can unlock it [stated: Jim, 2026-12-27, issue #403]. There is no tool, argument or bridge command that unlocks [handle: `engine\tests\photo-locks.test.ts` "only the user unlocks"].
- **The field** is "AI edits" (`editLock`, `MetadataDefinition.lua` schema 2), with a Metadata panel view of its own, LrC-AVG (`MetadataPanel.lua`).
- **The check** is in one place: `Dispatch.lua` asks `Locks.refusal` before each command's handler. A command is let through on a locked photo only when it is listed as exempt; a test fails while a new command is in neither list. A lock that cannot be read refuses the change.
- **Change from the issue:** "Allowed" is stored as a value of its own, not as nothing. With nothing stored, the panel shows "Allowed" for several photos that differ, and it cannot be chosen for them all [community: https://community.adobe.com/t5/lightroom-classic-discussions/custom-metadata-datatype-enum-value-does-not-appear-as-lt-mixed-gt-for-current-selection/m-p/15208713]. A photo nobody touched shows a blank, and is not locked.
- **An edit under way:** when the user locks the photo during an edit, the next pass is refused and a revert still works (`put_back`).
- **The Deck** says "Locked: …" for the selected photo from version 1.10.1 on. The Deck in this repository is 1.10.0, and an older Deck refuses a state with a field it does not know [handle: `engine\src\hud\channel-protocol.ts` `strictObject`, `LOCK_DECK`], so the line appears once the next release raises the version.

## Probe P8

Reported by the thread that ran it on Lightroom 16.1, in the checks catalog, 2026-12-28; its code was not pushed when this was written, so these are its words and not a handle [unverified]:

- Written in the normal gate, Lightroom's Undo removes the lock. Written with `withPrivateWriteAccessDo`, Undo passed it over and undid the step before it. The plugin uses the second.
- A new virtual copy takes over the lock either way. Clearing it on the copy leaves the photo's lock alone. The plugin clears it on copies it makes, and the tool's answer says so.
- The probe used another field of the plugin's. A lock set by hand in the panel was not tested: "Steps for Jim".

## Harness

`npm run locks:check` (`engine\src\devtools\locks-check.ts`). It asks nothing and takes a catalog marked with `npm run catalog:throwaway` that holds at least one photo. It edits no photo that was there: it makes a virtual copy, "AVG lock check", locks that, and tries the tools and the bare commands on it. Nothing can unlock the copy but the user, so it stays, locked, for Jim's part. A later run takes that copy again instead of leaving another; its edit then goes in as the engine's own put-back, the one edit a locked photo takes [handle: `engine\tests\locks-check.test.ts` "takes the copy an earlier run left locked"]. Two short runs follow his steps: `-- --undo` and `-- --after`; the last one removes the copy.

Results: `%TEMP%\LrC-AVG\locks-check\<time>\result.json`.

## Pre-run findings

- The three runs end as they should against a stand-in, and fail when the plugin edits a locked photo [handle: `engine\tests\locks-check.test.ts`]. That shows the harness works, not what Lightroom does.
- That a lock set in the Metadata panel is an Undo step is [inference]. The plugin locks again what an undo unlocked, so the answer does not change what the user sees.
- An undo that changed a locked photo is taken back with Lightroom's Redo [handle: `plugin\spec\Locks_spec.lua` "takes an undo back that changed a locked photo", against a stand-in]. That Redo does this in Lightroom, and that the photo's settings read as changed within 2 s of the undo, is [unverified] until `npm run locks:check` ("an undo of an edit under the lock is taken back").
- A lock set while a command waits is seen right before the change, and once more inside the write gate [handle: `Locks_spec.lua` "refuses a write when the photo was locked before the gate"]. That the plugin's field can be read inside the write gate is [inference]; when it cannot, the reading just before the gate stands.
- Lightroom updates the catalog's plug-in metadata when it first loads the new field [unverified].

## Steps for Jim

In the test session, after `npm run parity:auto` (it runs `locks:check`):

1. Run `npm run parity:session`. For this check it selects the copy named **AVG lock check** and says what to do in the **Metadata** panel: read **AI edits**, set it to **Allowed** and back to **Locked**, then set three photos at once.
2. After each action, answer its question with y or n.

Between the questions it checks by itself that an undo leaves the lock on, and at the end that the copy can be edited again. Then it removes the copy [handle: `engine\src\devtools\parity\session\locks-403.ts`].

## If something goes wrong

- If **LrC-AVG** is not in the menu, choose **File > Plug-in Manager**, click **LrC-AVG**, click **Reload Plug-in**, then **Done**, and look again.
- If the session skips this check ("no locked copy is known"), run `npm run locks:check`, then `npm run parity:session -- --only locks-403`.

## Observed

### Run 1, 2026-12-28, Lightroom 16.1: FAILED, two of six steps

Run by the project's PC session on the checks catalog, result `%TEMP%\LrC-AVG\locks-check\2026-12-28T15-29-18-848Z\result.json` on Jim's PC. The author of this page has not seen the file; what follows is that session's account [unverified].

1. **"an undo of an edit under the lock is taken back".** The undo was refused with `edit_protected` and the plugin's log says it was taken back, but the check read other settings than before. It did not save which. On an unlocked copy, undo and then redo gave the same settings back.
   - The check compared the two answers as text, so another order of the same names counted as a difference. It also took its "before" ahead of the lock, not right before the undo. Either can fail with nothing lost, and so can a real loss: which one it was is not known.
   - Now the check compares name by name and saves each differing setting with both values, in three parts: before the undo, by the undo, and up to 3 s after it.
   - The plugin took one reading that matched as proof that the photo was back. It now wants three in a row, and otherwise says that Redo did not bring the photo back [handle: `plugin\spec\Locks_spec.lua` "says so when the photo changes again after a redo had brought it back", against a stand-in].
2. **"the tools that edit, rotate or remove refuse it"** stopped at the check's own `select_photo`: "Lightroom did not select photo 62623 (active photo nil, 1 selected)". So `lr_begin_session` on a locked photo was not tried. A plain `select_photo` selects nothing when the photo is outside the source Lightroom shows [handle: `docs\reports\phase11\DEVELOP-309.md` "Run 1"]; that this was the cause here is [inference]. The check now opens the copy through its folder (`in_develop`).
   - `lr_begin_session` itself selects nothing: it reads the selected photo and refuses a locked one before the snapshot [handle: `engine\src\session\begin.ts` `checkBegin`, `editProtected`].

### Runs 2 and 3, 2026-12-28, Lightroom 16.1, joined batch 2: WORKED

run-2026-12-28T17-02-39-616Z on 0b75295 and run-2026-12-28T17-10-15-359Z on 07c49c4, the merged code. Reported by the parity run's session on Jim's PC; `%TEMP%\LrC-AVG\parity\auto\<run>\results.json` was not opened here. Unlocking by hand in the Metadata panel (`locks-403` of `npm run parity:session`) was not run then. Jim did it by hand in the test session of 2026-12-29: the panel showed Locked, one photo went to Allowed and back, then three at once, all answered y [reported by the project session that read rows 3.5 to 3.7 of the filled `LrC_AVG_TEST_SESSION.md` in the vault; not opened here].

## Verdict

Jim's.
