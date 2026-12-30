---
report: PUBLISH-377
phase: "11"
status: "WORKED on 2026-12-30: published to a Hard Drive service in Jim's session"
authored_by: "Claude Code (Opus 5.6), cloud session, 2026-12-28: purpose, harness, analysis. Observed is filled in from the saved results of Jim's run."
date: 2026-12-28
---

# Publish one collection (issue #377)

## Purpose

`lr_publish_collection` sends one published collection to its service, after a yes for that collection. It is off until the user turns it on in the Plug-in Manager, and read-only mode does not have it [stated: Jim, 2026-12-28, the parity plan's decision on #377]. The question: does Lightroom publish that collection and no other, and does it say when it is done?

**Go rule** (proposed [inference]): **go** when every step below is as expected. **No-go** when anything is published without a yes, or another collection goes along.

## Harness

`npm run parity:session`, part `publish-377` (`engine/src/devtools/parity/session/publish-377.ts`), in the checks catalog, with a Hard Drive publish service. Nothing leaves the PC. Jim sets up the Hard Drive service; the check makes two published folders in it and puts two photos into each, through a spike command that knows only Adobe's own Hard Drive service (`com.adobe.ag.export.file`) and deletes the folders again at the end [handle: `plugin/LrC-AVG.lrplugin/ParityProbe.lua`, `ops.publish_folders`]. Turning Publishing on and off stays with Jim, because no command may do it. Then:

1. With Publishing off, the tool is refused and both folders still wait.
2. With Publishing on, "AVG one" is shown, confirmed and published. "AVG two" must still wait, and the same yes must not work twice.
3. Jim says whether only "AVG one" is on the disk, and whether Lightroom opened a dialog.

## Observed

2026-12-28, Lightroom Classic 16.1, with publishing off, on ab57d06: asked for a real collection, `lr_publish_collection` refused with `PUBLISHING_OFF`; nothing was confirmed or published [reported from the run on Jim's PC by the parity lead thread]. 

2026-12-28, Jim's session (`publish-377`) on 1ba7527: **nothing was published** [reported from the run by the parity lead thread; the result file was not opened here].

- Off refused with `PUBLISHING_OFF`.
- The Hard Drive service and both folders were there, and Jim saw 2 photos in each (y). `lr_get_publish_status` gave 0 photos for "AVG one", so the tool offered nothing to confirm and the part stopped.

2026-12-29, by script on the Hard Drive service ("Untitled Export", `com.adobe.ag.export.file`), nothing published [reported from the run on Jim's PC by the parity lead thread]:

| Published folder | `getPhotos` | `getPublishedPhotos` | `lr_get_publish_status` on 1ba7527 |
|---|---|---|---|
| new, empty | 0 | 0 | |
| the same, 2 photos added | 2 | 0 | 0 photos |

So a photo without publication data was never published. `createPublishedCollection`, `addPhotos` and `delete` worked from our plugin on that service. What `getPublishCount` and `getEditedFlag` say after a publish is still open: the part records it.

2026-12-30 (UTC), Jim's second session (`publish-377`) on 14d6a6cf, with the fix below: **WORKED** [reported from the run on Jim's PC by the parity lead thread; the result file was not opened here].

- 2 photos waited, the publish finished, and 0 were left.
- After it both photos were "unchanged", with `publish_count` 1.
- Only the collection "AVG one" was published (Jim: y), and no dialog opened (Jim: n).

## Analysis

- Until 2026-12-29 the status read only `getPublishedPhotos`, "the publication data for photos in this collection" [handle: https://lrc.mcor.dev/modules/LrPublishedCollection.html]. A photo never published has none [handle: "Observed", 2026-12-29]. It now starts from `getPhotos`, "all of the photos in this collection" [same page], and a photo without publication data counts as never published; when some data names no photo, such a photo is `unavailable` instead, and data left over has a row of its own [handle: `plugin/LrC-AVG.lrplugin/Publish.lua`, `Publish.entries`; `plugin/spec/Publish_spec.lua`]. In Lightroom the two photos waiting were counted, and both read as published afterwards [handle: "Observed", 2026-12-30].
- A photo that has publication data but is no longer in the collection is `removed`, and the user is told before the yes. Whether Lightroom still lists such a photo is [unverified].
- A Hard Drive service opened no dialog, and the tool saw the publish finish [handle: "Observed", 2026-12-30]. Still [unverified] here: whether `publishNow` returns before the photos are sent, and under which names `getPublishSettings` gives the export settings. The code works either way [inference].
- The callback says when Lightroom is done, not what failed [handle: issue #377, "SDK reference"], so the engine reads the publish status again and names what still waits.
- The switch is checked in the plugin, and no bridge command writes a setting [handle: `plugin/LrC-AVG.lrplugin/PublishNow.lua`, `Dispatch.lua`].
- `publishNow` sends the whole collection, so no yes is asked for while the status of one of its photos cannot be read. A GPS position that could not be read is told of, never taken for none [handle: `engine/src/mcp/tools-publish.ts`, `propose` and `locationNote`].
- Only a Hard Drive service is checked. A website's service may ask for a sign-in or behave in other ways.

## Verdict

Jim's.
