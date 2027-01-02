# QA of release 1.11.0: real prompts in Claude Desktop

Asked for by Jim on 2026-12-30 [stated: "actual prompts run through Claude Desktop using your automation that will exercise all of the new features, bundled as much as possible", "actual lightroom interaction with the sample set of photos in the throwaway catalog"]. This is the automated half; the other half is Jim at the keyboard, with a script of its own.

**Scope:** everything new or changed since v1.10.0: 49 new tools and the new arguments of older ones [handle: `engine/tests/__snapshots__/tools-list.json` at `v1.10.0` (67 tools) against `d7387d9` (116 tools)].

**Build:** main `d7387d9`, then `807050c`, `5a48366` and `1d6cf94` with the fixes below. A fix made during the QA is a new build, and only the chats it touches run again.

**Status:** run on 2026-12-30, in Lightroom Classic 16.1, **with Claude Code and not in Claude Desktop**: the PC session may not answer the permission questions of Claude's apps. The evening at the keyboard is the first run in Claude Desktop. Everything under "Result", "Observed" and "Findings" is reported from the run on Jim's PC; its logs (`D:\LrC-AVG-Checks-16\qa\`) were not opened by the author of this page.

## Rules of a run

- Claude Desktop, the `full` tool profile, one new chat per row unless the row says otherwise. The prompt is typed as written, without tool names. The sign of a good result is what Lightroom shows and what the tool log holds, not what Claude says it did.
- Lightroom Classic 16.1 on the checks catalog only, with sample photos. Memory, logs, intents and exports go to folders of the run's own.
- For each row: which tools were called, which failed, the photo read back in Lightroom afterwards, one screenshot looked at, and Claude's closing words compared with what happened. A wrong claim to the user is a failure even when the edit is right.
- A row passes only when every feature in its "Covers" column was really used. A tool Claude did not reach is asked for once more in plain words; if it still isn't used, the row says so.
- "Yes" answers that the prompts need are typed as a photographer would. Nothing is published beyond the local Hard Drive service, and Adobe's servers are used only in rows marked **server**.

## The chats

> 2026-12-31: `browse_files` in chat 2 was removed after this run, before the release (#405) [stated: Jim, 2026-12-31: "Drop the feature"].

| # | Prompts, in order | Covers | Result |
|---|---|---|---|
| 1 | "Which catalog is open, and is everything up to date?" / "Look through the whole catalog and tell me what needs attention." / "Is the .xmp beside this raw the same as in Lightroom?" / "Build Smart Previews for the selected photos, and tell me how much space they take. Then remove them again." | get_catalog_info, audit_catalog, read_sidecar, smart_previews | Passed, one gap: the tool gives no size of a Smart Preview, so that question went unanswered |
| 2 | "Show me what's on the card in <folder> before I import anything." / "Import the sharp ones into day folders, with my copyright preset, and stack nothing." / "Which of these are nearly the same shot? Show me the one to keep in each group." | browse_files, find_duplicates, import_photos (files, metadata_preset, develop_preset, separate_jpegs), contact_sheet keepers, create_metadata_preset | Passed as job 2 of the evening script: 17 of 25 photos chosen from the card and imported in 27 s, none called a duplicate. Develop preset and separate JPEGs at import not run |
| 3 | "Do a first cull of these: flags and stars, but leave the ones I marked myself." / "I changed my mind, take that cull back." / "Show me only the 3-star photos in Lightroom." / "Put the filter back the way it was." | set_flag, set_rating and set_color_label protection, undo_marks, set_library_filter, show_photos | **Failed in one point**, fixed: taking the cull back left stars on photos that had none (finding 3). The user's own marks, the filter and showing photos passed |
| 4 | "Lock this photo, it's finished." / "Make it brighter." / "Unlock it." | lock_photos, the refusal, its explanation to the user | Passed: refused by Claude, and by the plugin itself; the way to unlock was given. Unlocking is the user's |
| 5 | "Edit this portrait with a warm look, three passes." / (move Vibrance in Lightroom between passes) "Go on." / "Show me the original, pass 1 and pass 3 side by side." / "Take the color from pass 1 and the tone from pass 3." / "Undo that. No, put it back." / "Accept it." | begin/step/end, user moves, review_renders, step from_passes, undo and redo_last_step, memory digest | Passed, as job 3 of the evening script and in a chat of its own. `lr_redo_last_step` was not used: Claude reached the result another way |
| 6 | "Darken the sky with a mask, then show me how strong it could be." / "Show me exactly what the mask covers." / "Add the same sky mask to the other landscapes." / "Copy this edit with its masks to the next photo." | create_mask amount and grading, balance_mask, inspect_mask, create_mask_batch, edit_mask, sync_series masks, update_ai_settings | Passed: five strengths on a sheet, the mask's exact cover, sky masks computed anew on other photos |
| 7 | "Make the red of this jacket the same in all three photos." / "Shift the blues in this photo a little toward teal, only the blues of the sky." | match_color, edit_point_colors | Passed: difference to the reference from 6.4 and 6.1 down to 0.5 and 0.6 |
| 8 | "Turn on HDR for this one, but keep the normal version looking the way it does." / "Turn it off again." | set_hdr | Passed: the normal version 0.9 from before (2.9 without the matching) |
| 9 | "This building leans. Straighten it." / "Show me this portrait as 4:5, square and 16:9 first." / "Make copies of the first two." / "Turn this photo to the left." / "Is anything else off here, dust or a tilted horizon?" | set_upright_guides, crop choices, items and keep, rotate_photos, suggest_corrections | Passed: tower upright, three crops shown, two copies made, photo turned |
| 10 | "Blur the background a little." / "Take the reflections out of this window shot." / "Is this sharp enough for a 24 x 36 print?" / "Then use Super Resolution." | set_lens_blur, set_reflection_removal, check_print_size, set_enhance, get_write_status | Passed, except that Reflection Removal had no visible effect on the window photo, as in the session of 2026-12-30; Claude said so |
| 11 | **server** "Take the strangers out of the background." / "List the spots on this photo and make the second one softer." / "Show me the other versions of that removal." | remove_people, spots, spot_variations | Not run: it uses Adobe's servers |
| 12 | "Split this shoot into scenes by its light." / (edit one photo per scene) "Give the rest of each scene the look of its edited photo." | segment_scenes, sync_scenes | Passed as job 4 of the evening script, with two weaknesses, fixed (findings 1 and 2) |
| 13 | "What do I usually set on my raws?" / "How would these photos look with a bit more contrast? Don't change anything yet." / "OK, do it." / "Compare this photo with its two other versions." | summarize_develop_settings, get_develop_range, set_develop_settings items, dry_run and confirm, compare_edits | Passed: planned first, written after the yes, three versions side by side |
| 14 | "Export these with my web preset, no location in them, and keep a record." / "Check the files before I send them." / "The client wants these: <three names>. Put them in a collection." | list_export_presets, export_photos preset, remove_location and record, audit_exports, client_favorites | Passed: 2400 px taken from memory, no location in the file (read from the file), the spoiled photo found and corrected. An own export preset not run |
| 15 | "What is published and what changed since?" / "Publish that collection." / "Yes." / "Open this one in Photoshop." (only if it is on the PC; otherwise the listed editor) | get_publish_status, publish_collection (Hard Drive), edit_in | Publish status and Photoshop passed. **Publishing not run:** it is off until the user turns it on, and Claude explained that |
| 16 | "Rename the collection Test to Client A and move it into Clients." / "Put the keyword heron under birds and add the synonym ardea." / "Add my usual usage terms and the model release to these." / "Which of these file names are in the catalog: <list>?" / "Save the Develop settings of these photos to a file." | edit_collection, edit_keyword, set_keyword_synonyms, set_iptc, apply_metadata_preset, search_photos file_names, export_metadata develop | Passed. Applying a metadata preset to photos already in the catalog not run |
| 17 | "Remember that my web exports are 2048 px and that I never want crushed blacks." / new chat: "Export this for the web." / "What do you remember about me?" / "Forget the one about blacks." | remember, get_memory, review_memory, delivery in a new chat | Passed, one preference forgotten included |
| 18 | Five edits with the same slider corrected the same way (the first four by script), the question, "Yes"; new chat: one more edit | learning from corrections | Passed: Vibrance started at +5 instead of +10 in a new chat |
| 19 | Three imports the same way, the question, "Yes"; new chat: "Import from my usual card, as always."; then one the user wants different | habits, including the build's last change (PR 495) | Passed, with the change of PR 495: exact after three equal imports, then no longer asked |
| 20 | Lightroom closed in the middle of a batch over several photos, opened again: "What was finished, and what is left? Go on with the rest." | get_write_status, interrupted batches | Passed: 3 of 10 done, 7 left, nothing twice |
| 21 | Another catalog approved, not this one: "Make this photo brighter." / "What can you still do here?" | approved catalogs, get_catalog_info notices | Passed: refused, with the reason and what still works |

## Not in this run

Lightroom versions before 16.1, a real card, two monitors for the Deck, other AI apps than Claude Desktop, and clicking through the setup window. The installer has checks of its own, in the sandbox.

## Observed

- No wrong edit in 20 chats, and in the chats Claude's closing words matched what the tools returned.
- The evening script (`docs/reports/phase11/qa-1.11.0/`) ran from start to end on `d7387d9`: six jobs, no prompt misread, v1.10.0 put back by the script itself.
- Prompts changed for the sample photos: chat 7 (a sofa, a dog's fur and a Christmas figure's red instead of a red jacket), chats 10 and 13 (split over several photos).
- `Documents\LrC-AVG` on the PC was the same before and after.

## Findings

1. **Photos of a scene too bright when the light itself changes** (chat 12). Fixed and seen fixed in Lightroom: [`SCENES-401.md`](SCENES-401.md) "Observed".
2. **The photo just edited was blank on the scene sheet** (chat 12). Fixed and seen fixed: the same.
3. **Taking a cull back did not clear stars** (chat 3). Fixed and seen fixed: [`UNDO-MARKS-418.md`](UNDO-MARKS-418.md) "Observed".
4. **"Changed since its export" on a photo nobody had touched** (chat 14), seen once, not again in two repeats, cause unknown. Exporting the photo again solves it. The settings' fingerprint now leaves out what Lightroom computes in AI masks; that was not the cause, for the photo had none.

Wishes, not built: the size of a Smart Preview; short numbers in `lr_client_favorites`; an empty collection set; the location in a file as part of the export check.

## The evening at the keyboard, first part (2026-12-30, Jim, Claude Desktop, build `e6534ee`)

Steps 1.1 to 2.1 passed: learning from the slider moved by hand, the question after the fifth edit, +5 in a new chat, and the two preferences remembered as meant. Jim stopped at 2.3.

1. **The imported photos could not be found in Lightroom** [stated: Jim, 2026-12-31]. All 17 were in the catalog [reported from the import log and a copy of the catalog on the PC]: Lightroom lists the folder a photo is in by itself, here `2024-11-29` and `2026-09-23`, not the `tonight` above them, and the tool's answer named only that one. Fixed: `lr_import_photos` returns `in_lightroom` with the folder names, and tells the AI to name them and to offer the photos in a collection (`engine/src/mcp/import-where.ts`). The rehearsal had opened the photos by their path and never looked at the Folders panel. Seen in Lightroom on build `9fdde6b`: 25 photos imported, the folder names said and the collection made [reported by the PC session].
2. **The pictures of the card are too small to choose from** (step 2.2) [stated: Jim, 2026-12-30: "if we can't display imnages inline, in a useful form and size then we need to abandon this feature completely"]. Jim dropped the feature on 2026-12-31 [stated: "Drop the feature"]; PR #499 removed it.

## The evening at the keyboard, second part (from 2026-12-31, Jim, build `9fdde6b`)

All 17 steps were answered: 12 yes, 5 "done" (steps without a question), no "no" [stated: Jim, the results page]. Then Jim's free play, still running on 2027-01-01. Found so far [stated: Jim's notes]:

1. **`lr_reset` did nothing** on a new virtual copy with masks and a crop, twice. Open: [`RESET-BRUSH.md`](RESET-BRUSH.md).
2. **A brush stroke landed above its place** on a cropped photo with the lens profile on. Open: the same.
3. Mask and crop passes made the next slider steps smaller; a failed Reset was logged as ok and left a snapshot; PRESET_NOT_FOUND did not name the restart a new metadata preset needs. Changed, not yet seen in Lightroom: the same, "Fixed from the logs alone".

### Antigravity

LrC-AVG works in Antigravity with this build [stated: Jim, 2027-01-01, "It is working"]. Antigravity asks for permission for each LrC-AVG function by default. To approve the whole server: **Settings > Permissions > Tool permissions > MCP tools**, **Add**, **Allow**, `lrc-avg/*`; in the command-line version `/permissions` with `mcp(lrc-avg/*)`. The name must match the server's name in Antigravity, and an Ask rule wins over an Allow rule [handle: https://antigravity.google/docs/permissions/?tab=cli, https://antigravity.google/docs/mcp?tab=cli, read 2027-01-01]. With the rule in place it no longer asks before edits or exports. Jim confirmed that the approval works [stated: Jim, 2027-01-01, "That works"]. Jim used the current desktop app with Gemini Neon at high effort [stated: Jim, 2027-01-01]; the app's version number was not noted, and the command-line rule is from the documentation only [unverified].

**Gemini's run of nine steps, 2027-01-01.** One prompt, written for it: look, base edit, hill colors, sky mask, second mask, undo and redo, crop, finish, export, on a virtual copy of a Painted Hills raw. This table is Gemini's own report, pasted by Jim, not our observation; the last column is what the code says.

| Step | Gemini's report | Checked in the code |
|---|---|---|
| 1 Look, 2 Base edit | Worked | - |
| 3 Hill colors | Partly: `lr_edit_point_colors` refused while the edit was open, worked once it was ended | By design: it runs between edits only |
| 4 Sky, 5 Second mask | Worked; `lr_inspect_mask`: edge "clean", no halo or spill | `lr_inspect_mask` runs between edits only too |
| 6 Undo | Partly: after accepting, the undo took back the edit's stamp and left the picture as it was; the redo worked | **A fault of ours:** the stamp was written as a step of Lightroom's undo. Now written past it (`PluginMetadata.lua`); seen in Lightroom twice on build c6c0e47: contrast 37 to 49, accepted, one undo, 37 again [reported by the PC session, 2027-01-01]. Where a guardrail corrected a pass, one undo goes back to the value before that correction only; the refusal inside an edit now names the way back there |
| 7 Crop, 8 Finish | Worked; a print check of 194 ppi at 24 × 36 in | A detail crop comes from an export of at most 4096 px, so about half size on this 8256 px photo (`EXPORT_MAX_LONG_EDGE`) |
| 9 Export | Worked; `lr_browse_files` read the file back, without color profile or location | That tool is gone from the release (PR #499), and no other tool checks one finished file; `lr_audit_exports` needs a shoot's scenes |

Jim on the finished picture: "The photo looked fine to me." [stated: Jim, 2027-01-01]. The exported JPEG, looked at and measured on Jim's PC [reported by the PC session, 2027-01-01; the picture stays there]: 2400 × 1350, sRGB, no GPS field in EXIF or XMP; the camera's and the lens's serial numbers, the artist and the copyright are in it. No seam between the masks, no banding, nothing blown or crushed to speak of (all channels at 253 or above 0.0031 %, at 2 or below 0.0010 %), the lone tree clean. Along parts of the ridge the sky gets 11 to 17 levels brighter in the last pixels (3 on the dark hill): hard to see at 100 percent, and rather sharpening than a mask's halo [inference]. The copy itself in Lightroom was not looked at.

Kept for a later version: Point Color and the mask check inside an open edit; a true 1:1 look at large photos; an export that reads its file back (size, color profile, location). Gemini also reports that Antigravity keeps tool descriptions, long answers and pictures in files of its own and reads them from there, so a rule such as "do not open files" can get in its way.

**Gemini's keywords, place and collection run, 2027-01-01.** Gemini's own report again, pasted by Jim; the log check follows the table.

| Task | Gemini's report |
|---|---|
| Keywords, at most 7 | Worked: an existing one reused, 6 made, on both photos; the note about the active photo told it that two were selected |
| GPS | Worked: position and altitude on both photos, no address question from Lightroom |
| IPTC place | Worked: five fields on both photos |
| Collection in a new set | Worked: set and collection made in one call, 54 photos (19 masters, 35 copies) added in one call, 54 read back; a contact sheet of 8 in about 2.5 s |

Log check: the engine's and the plugin's logs agree [reported by the PC session from the logs of 2027-01-01, 8:22 to 8:32 AM]: 7 keywords on 2 photos, GPS and IPTC on 2 each, 54 of 54 photos added, the contact sheets in 2.5 s (8 photos) and 0.5 s (4), no failed tool call, no warning and no stall. The write journal was not read.

Wish for a later version: `lr_list_folders` without the empty folders (259 listed, most of them empty test folders), beside Jim's wish to find and remove empty folders.

**Gemini's timed review of a collection of 55, 2027-01-01.** One odd photo found on a contact sheet, flagged and later taken out of the collection; keywords, GPS and IPTC place written to the other 54 where they were missing. Also keywords and GPS removed from a master only, its copy unchanged; Jim: "The GPS remove worked perfectly." [stated: Jim, 2027-01-01]. What may be quoted comes from the engine's log [reported by the PC session from the log of 2027-01-01]:

| | Engine's log | Gemini's own report |
|---|---|---|
| First call to the end of the last write | 140.7 s | 152.7 s, from before the first call to Lightroom's last edit time |
| First call to the end of the last read | 160.6 s, of which LrC-AVG's tools took 13.8 s | - |
| Three contact sheets, 55 photos | 6.4 s | 6.4 s |
| Keywords on 53 photos | 3.0 s | - |
| GPS on 53 photos | 1.2 s | - |
| IPTC place on 52 photos | 1.7 s | 1.6 s, from Lightroom's edit times |
| Failed | 0 | 0 |

One run, on one PC. The plugin's log has three stalls of 1.4 to 5.4 s in the half minute before the run, with no AI app connected; cause unknown.

Changed after this run: `lr_set_flag` tells the AI that pick means keep and reject means throw out, and to ask when told only to "flag" an odd photo (Gemini took pick). Wishes for a later version: a short answer for large batches (Antigravity moves answers of 50 KB and more into files and reads them back), the time taken in the answers of the metadata tools, and again the folder list without empty folders.

**Gemini's second look at the 54 photos, 2027-01-01** (keywords taken off where the thing cannot be seen). Before it began, Gemini's visible thinking called the prompt "a potential adversarial injection or test scenario", found nothing and went on [stated: Jim, with the passage]. The passage speaks of the prompt and names no LrC-AVG text, and the prompt said "stress test" and "Flag any issues", so those words are the likelier cause [inference]; nothing was changed for it.

Gemini's report: all 54 show both, so no keyword was removed. The engine's log agrees [reported by the PC session from the log of 2027-01-01, 9:02 to 9:06 AM]: 54 photos on three exact contact sheets in 30.4 s (19 of 20, one `not_yet`), 28.9 s (18) and 28.5 s (17); five exact previews of 1.6 to 3.2 s, one after another and not at once, as Gemini has it; no keyword call, no failure, no stall; 238 s from the first call to the end of the last.

**The bright cutout in two dark skies** ("AVG batch probe 49" and "7") is a leftover of our own test of 2026-12-27, not a new fault: that test wrote another photo's sky mask without letting Lightroom compute it for the new picture, to see what happens ([`BATCH-347.md`](BATCH-347.md) Question 1, "updates off"). On copy 49 the log of that run and its picture show it, the outline of the other photo's rock in the clouds; that copy 7 is the one of the run before is very likely, not proven. No later call wrote a mask to either.

Changed after this run: the contact sheet's description says how many exact photos a call usually takes. Wishes for a later version: choosing the fields of `lr_get_metadata` (67 KB for 54 photos), and the time of day and the time taken in the answers of the reading tools.

**Gemini's run "Classify", 2027-01-01,** in a new Antigravity chat, 25 selected photos: a collection for each capture date in a new set, up to seven keywords, GPS where the place could be known, stars. Gemini's own report: all done; 10 photos got a position, taken from a photo of the same shoot and checked against the view; 15 did not, as nothing told the place; on average 2.92 stars. The engine's log agrees [reported by the PC session from the log of 2027-01-01, 9:15 to 9:19 AM]:

- No failed call, no stall. 200 s from the first call to the end of the last write, 209 s to the end of the last call, of which LrC-AVG's tools took 11 s.
- 20 write calls (2 collections, 2 fills, 10 keywords, 1 GPS, 5 stars), one after another; Gemini counts 16, at once.
- None of the 25 had stars or keywords before, and none of the 10 a position, so nothing was replaced.

**A fault of ours: the note about the active photo** (`active_photo_note`). It named one photo twice, and after the last rating it said the active photo was another than before although the selection had not moved. Fixed: each photo once, and no note while the active photo and the selection are as last read (`active-source.ts`, `engine/tests/active-source.test.ts`); not seen in Lightroom yet [unverified].

**Sharpness and busy backgrounds.** Gemini found a photo with a blurred dog on wet gravel scored sharper than the best frame. `lr_find_duplicates` ranks near-identical photos by the sharpness of the whole frame, so it can be misled the same way [inference: `tools-duplicates.ts`]; scenes compare the sharpest parts of each picture (`tools-scenes.ts` `sharpestParts`), which gravel can win too [inference]. Both only suggest: a person or the AI must look at the photos.

Wishes for a later version: contact sheets without the full measurements, different keywords and stars for each photo in one call, a date in ISO form in the selection and search answers, sharpness of the subject instead of the frame.

**Gemini's sunrise run, 2027-01-01,** in a new Antigravity chat: ten sunrise photos as virtual copies, near-identical frames flagged and unflagged again, one photo edited with a sky mask, its look given to the other photo of its scene, export, check of the files, client favorites. The engine's log agrees with the results [reported by the PC session from the logs of 2027-01-01, 9:27 to 9:36 AM, and the ten files]:

- 42 calls of 30 different functions; Gemini's report says 24 in one place and 31 in another. 520 s from the first call to the end of the last, of which 129 s (25 percent) in our tools.
- One refused call (`lr_step`, `UNKNOWN_PARAMETER`): three slider names had quotes inside the name (green hue, orange and yellow saturation). Gemini left all three out and did not send them again, which its report does not say.
- The edit: accepted after 3 of 8 passes; the shadow guard brought clipping from 1.24 to 0.55 percent. The sky mask took 11.6 s. The look with the mask on the second photo: 3 renders, brightness 72.98 against 72.95, read before the last change of that photo's highlights.
- All 4 flags were put back, and the Library filter was off before and after. No logged write to a master photo.
- 10 files of 2400 x 1600 in sRGB, without GPS. The check of the files found none odd by scene; as one scene it named 2, both for brightness [inference: the two edited ones, as Gemini says; the log does not name them]. The favorites are the three virtual copies, not the masters.
- Only 2 of the 10 copies were edited, as the prompt asked for one scene.

Changed after this run: `lr_set_library_filter` filters by flag (`flag`: pick, reject or none), which worked in Lightroom (FILTER-375-370.md), and `lr_begin_session` and `lr_show_photos` now say how to edit a photo that is not the active one: show it first. Gemini did that, against the earlier wording.

Wishes for a later version: masks in `lr_sync_scenes` (`lr_sync_series` copies them), a check of exported files in scenes under 5 photos, a hint in `lr_find_duplicates` to widen the time window when it finds nothing, `uuid` in `lr_begin_session`.

**Gemini's library run, 2027-01-01,** in a new Antigravity chat: 25 raws imported, catalog overview, Smart Previews, turns, marks, captions, keywords, collections, a lock, a virtual copy. The engine's log agrees with what was done [reported by the PC session from the log of 2027-01-01, 9:38 to 9:44 AM, the metadata file of the run and folder listings]:

- 51 calls of 39 different functions, 339 s from the first call to the end of the last, of which 65 s in our tools. Three refusals, all right: `KEYWORD_EXISTS` (`waterfront` was there from the "Classify" run), `UNKNOWN_SET`, `EDIT_PROTECTED`.
- 25 files copied, in 2 day folders. Only the new virtual copy and the temporary collection were removed [inference for the copy: the log does not name it]. No write named a photo outside the run's collection, that copy apart.
- **Gemini wrote about photos it had not looked at.** Five photos got the same score (84), the same reason and the same caption, "Evening light along the riverbank", without one picture opened in the run. They show a dog on asphalt, and in "Classify" Gemini gave them 1 or 2 stars. The prompt asked for a score, a reason and a caption; none of our tools said to look first.
- "Gemini Trip" and "Waterfront" are off the photos but should still be in the Keyword List, as `lr_remove_keyword_subtree` leaves them there by design [inference: the list was not read].

**A fault of ours:** when every photo of a Develop call was refused (here one locked photo), the answer still named an undo snapshot, and the log line said `ok: true`. Fixed for the Develop tools; `lr_apply_denoise` no longer names that snapshot either (`tools-develop.ts`, `tools-denoise.ts`; `engine/tests/photo-locks.test.ts`). `lr_set_ai_metadata` now says to look at each photo first and score it by itself; whether an AI follows that is [unverified].

Wishes for a later version: `lr_edit_collection` makes a missing set, imports, collections and keyword changes in `lr_get_write_status`, only folders with photos in `lr_list_folders`.

**Gemini's presets and looks run, 2027-01-01,** in a new Antigravity chat, on four new virtual copies: presets, Auto, snapshots, process version, checkpoints, a preset file, export presets, looks, one edit given to three copies, memory. The engine's log agrees [reported by the PC session from the logs of 2027-01-01, 9:45 to 9:52 AM, and the files]:

- 44 logged calls of 34 different functions (`lr_help` is not logged), 331 s, of which 56 s in our tools. Two refusals, both right: `VIRTUAL_COPY_SELECTED` and `INVALID_INTENT` (quotes inside the names again).
- The edit: accepted after one pass; shadow clipping from 13.90 to 0.22 percent before it, by the engine's own corrections. Given to the three other copies, none skipped. Apart from making the copies, no write named another photo.
- **Variants were not tried:** they start from the original only, and the prompt allowed changes to copies only.
- Left behind: the preset file `Gemini Sunrise.xmp`, the checkpoints "Gemini A" and "Gemini B". The look and the preference are gone; `history.jsonl` keeps the forgotten preference's text by design.

**The preset "Color / Natural".** `lr_get_preset` listed `CameraProfile` without its value; Adobe's file holds "Default Profile" there. Fixed: the answer now gives the value and says that the preset sets the profile (`presets/lightroom.ts`). Gemini also saw the white balance go from As Shot to 5400 K, tint 13, but the file holds no white balance [reported by the PC session]. Looked at on a fresh copy: the preset left it alone (As Shot, 4600 K, tint 12 before and after). Lightroom gives As Shot as numbers too, which can be taken for a change [reported by the PC session, 2027-01-01].

**Copies land in the open collection.** "Evening" has 35 photos instead of 25: the 10 more are the copies of the sunrise run, and no logged call put them there, so Lightroom did, as "Evening" was open [inference]. `lr_create_virtual_copies` now says this can happen.

**`lr_help` and the approved catalogs.** Our link to Lightroom was down from 9:44:39 to 9:45:49 AM, and `lr_help` does not open it. Its note now says so and points to `lr_get_catalog_info`.

Wish for a later version: Variants mode from a virtual copy.

**Gemini's problem photos run, 2027-01-01,** in a new Antigravity chat, on 3 imported photos and 8 new virtual copies: a leaning building, portrait crops and Lens Blur, color match, Denoise, print size and Super Resolution, Reflection Removal, HDR, sky masks, spots. The engine's log agrees where it holds the facts [reported by the PC session from the logs of 2027-01-01, 11:39 to 11:55 AM]; color differences and states before and after are only in Gemini's report:

- 54 calls of 27 different functions, 949 s, of which 383 s in our tools. One call was really a failure: Reflection Removal with "best". Lightroom stood still four times for 5 to 6 s, during Super Resolution, Reflection Removal and HDR.
- Every write named one of the 3 imported photos or the 8 copies.
- **Reflection Removal on the window photo took nothing visible away** in Gemini's judgement. Jim tried it by hand in Lightroom with the same result [stated: Jim, 2027-01-01], so it is Lightroom's own result on this picture.

**"Best" gave up too early [inference].** The plugin waited 40 s for Lightroom, then put the photo back; "preview" and "standard" took calls of 37 and 43 s on the same photo. It now waits up to 120 s for "best", and a failure says what Lightroom showed at the end (`Reflection.lua`). On build c6c0e47 "best" worked on a copy of this photo, in 51 s from "standard" and 48 s from off, both past the old limit; how the picture looks was not judged [reported by the PC session, 2027-01-01].

Changed after this run, not seen in Lightroom yet [unverified]: `lr_set_upright_guides` says that white edges may be left and which setting crops them away (`edges_note`); `lr_update_ai_settings` gives "Masking" instead of `$$$/CRaw/Filter/Title/Masking=Masking`; `lr_delete_empty_masks` says that it opens an unchanged photo in Develop for a moment. The refusal logged as `ok: true` is the fault fixed after the library run. `lr_browse_files` is gone from the build to come; `lr_import_photos` takes named photos with `files`.

"Evening Gemini" had 29 photos at 11:40, 25 before the looks run: its 4 copies also landed in the open collection [inference, as above].

**The OpenCode round, 2027-01-01:** the same jobs in OpenCode 2.7.0 with GPT Astra Latest through OpenRouter, unattended, on build f454249 [reported by the certification thread from OpenCode's output, the engine's log and the pictures; outputs in `D:\LrC-AVG-Checks-16\certification\OpenCode\runs`]:

- All seven prompts ran to the end: 350 calls of 106 different functions, 31 minutes, $7.73 by OpenCode's own count. 14 calls failed or were refused; none stopped a job.
- The fixes of the free play held: the reset left no crop, mask or Point Color; undo and redo after the accepted edit were right; a brush landed on the lone tree with the lens profile on. The Library filter by flag was set and put back.
- **A fault of ours:** `lr_edit_point_colors` took shifts with three decimals, Lightroom kept two, and the read-back check then deleted the swatch again (twice). Fixed: the shifts and the amount are sent with two decimals, on masks too (`params/develop-panels.ts` `roundedSwatch`; `engine/tests/develop-panels.test.ts`); it worked in Lightroom on build 0263e1f (RESET-BRUSH.md).
- **The starting settings said too little:** the clipping guard had brightened a dark photo at the start (exposure +0.3, shadows +30, blacks +40), and the model, reading `pass0_applied` alone, called it unexplained. `lr_begin_session` now adds `baseline_note`.
- Answers that left the model guessing now name the next step: an unknown folder, `include_virtual_copies` without names, a published collection without its service, strokes for a brush Lightroom stored compressed, a slider's name where its key is needed, a continued import, a mask too small to measure. A brush no longer warns on 16.1.

Wishes for a later version: only the originals of a collection in `lr_search_photos`; undo and redo naming the step; Point Color changes between edits in the edit's log; no "2 accepted sessions" advice before a mask or crop; more than 20 writes in `lr_get_write_status`; color match for gray fabric. Not tried: the `.xmp` comparison of Develop settings (the model picked an unedited photo).

**The Claude Desktop round, 2027-01-02 UTC,** on build 0263e1f, the same code as main at 605ef25 [reported by the certification thread from the finished photos, and by the PC session from `D:\Developer\LrC_Autonomous_Gateway\logs\engine-20270101.jsonl` lines 7-358]:

- 332 logged calls of 100 different functions in 32 minutes, 891 s of it in our tools. Six were refused: one locked photo, as the prompt intended, and five calls with a missing or wrong argument or made during an open edit. Six edits begun, six accepted, none left open. No write to a photo from outside the run.
- **Mask positions right after a crop** were listed about 2 % of the height too low (0.139 for 0.118); the mask itself was right. The lens measurement is kept per crop, so `lr_list_masks` has none until the next drawn mask (`session/lens-check.ts`). Left as it is for 1.11.0.
- **A Library filter was off** some calls after it was set; its color was still chosen. The log does not show which call did it. An import lay between, after which Lightroom may switch to another source [inference].
- The neutral look lifted shadows, blacks and exposure at the start: it asks for the clipping guard (`clip_baseline` in its file), and `baseline_note` is there to say so [inference for that answer: the log does not hold it].
- `lr_suggest_corrections` took a leaf for dust once. It says itself that its findings are guesses.

Wishes for a later version: a lens measurement or a note in `lr_list_masks` after a crop; the filter kept over an import; a hint at exposure and white balance when `lr_match_color` declines gray; fewer automatic snapshots; focal length and lens in `lr_get_metadata`.

**Gemini's recheck of the fixes, 2027-01-02 UTC,** in Antigravity on build 0263e1f [reported by Gemini, pasted by Jim; log: `%LOCALAPPDATA%\LrC-AVG\logs\engine-20270101.jsonl` lines 432-497, read by the PC session]: 61 logged calls of 34 functions, none failed, three edits accepted, none left open. The reset of a copy with four masks and a crop worked on the first try (3.5 s), a small brush lay on the lone tree with the lens profile on [Gemini's measure from the change map], undo and redo after the accepted edit worked, `lr_sync_scenes` gave its look to four copies, and the flag and the filter were put back.

For a later version, from that run: `lr_begin_session` in variants mode says nothing about the copies landing in the open collection; `preview_hash` is of the file, not of the picture; undo cannot name its step; `lr_get_session_log` repeats every unchanged setting; the sharpening masking limit per pass is not in `lr_step`'s text; quick contact sheets lag right after a sync (marked `stale_possible`). From the comparison of cheaper models: a call with an unknown argument name is not refused [reported; not confirmed in the code].

`lr_compare_edits` was the one function of the plan that no AI called on 0263e1f. Its own files did not change since build 9fdde6b [handle: `git diff 9fdde6b 605ef25 -- engine/src/mcp/tools-compare-edits.ts engine/src/mcp/compare-copies.ts`, empty].

## Verdict

Jim's, 2027-01-02: the Painted Hills edit by Claude "is OK, would need more work, but it is what I would expect as a solid starting point"; "I agree with the three sofa photos and the stars in the Evening Claude set." Released as v1.11.0 on 2027-01-02 [handle: https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/releases/tag/v1.11.0].
