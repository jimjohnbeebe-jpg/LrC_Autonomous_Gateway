---
report: PHOTO-LOCKS-403
phase: "11"
status: built, not yet run in Lightroom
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

`npm run locks:check` (`engine\src\devtools\locks-check.ts`). It asks nothing and takes a catalog marked with `npm run catalog:throwaway` that holds at least one photo. It edits no photo that was there: it makes a virtual copy, "AVG lock check", locks that, and tries the tools and the bare commands on it. Nothing can unlock the copy but the user, so it stays, locked, for Jim's part. Two short runs follow his steps: `-- --undo` and `-- --after`; the last one removes the copy.

Results: `%TEMP%\LrC-AVG\locks-check\<time>\result.json`.

## Pre-run findings

- The three runs end as they should against a stand-in, and fail when the plugin edits a locked photo [handle: `engine\tests\locks-check.test.ts`]. That shows the harness works, not what Lightroom does.
- That a lock set in the Metadata panel is an Undo step is [inference]. The plugin locks again what an undo unlocked, so the answer does not change what the user sees.
- An undo that changed a locked photo is taken back with Lightroom's Redo [handle: `plugin\spec\Locks_spec.lua` "takes an undo back that changed a locked photo", against a stand-in]. That Redo does this in Lightroom, and that the photo's settings read as changed within 2 s of the undo, is [unverified] until `npm run locks:check` ("an undo of an edit under the lock is taken back").
- A lock set while a command waits is seen right before the change, and once more inside the write gate [handle: `Locks_spec.lua` "refuses a write when the photo was locked before the gate"]. That the plugin's field can be read inside the write gate is [inference]; when it cannot, the reading just before the gate stands.
- Lightroom updates the catalog's plug-in metadata when it first loads the new field [unverified].

## Steps for Jim

For the test session, after `npm run locks:check` has run:

1. In Lightroom's Library, select the photo with the copy name **AVG lock check**. In the Metadata panel, open the menu at the top left and choose **LrC-AVG**. **AI edits** reads **Locked**.
2. Set **AI edits** to **Allowed**, then to **Locked** again. Touch nothing else in Lightroom.
3. Run `npm run locks:check -- --undo`. The last line but one says WORKED.
4. Select that copy and two other photos. Set **AI edits** to **Locked** for the three, then to **Allowed**. All three read **Allowed**.
5. Run `npm run locks:check -- --after`. The last line but one says WORKED.

Questions (y/n):

- Was **LrC-AVG** in the Metadata panel's menu, and did the copy read **Locked**?
- Could you set several photos at once, and did each one take it?

## If something goes wrong

- If **LrC-AVG** is not in the menu, choose **File > Plug-in Manager**, click **LrC-AVG**, click **Reload Plug-in**, then **Done**, and look again.
- If `-- --undo` or `-- --after` says no locked copy is known, run `npm run locks:check` first.

## Observed

Not run yet.

## Verdict

Jim's.
