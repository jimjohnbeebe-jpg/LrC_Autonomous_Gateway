---
report: PUBLISH-377
phase: "11"
status: "the refusal while off was seen on 2026-12-28; publishing waits for Jim's session"
authored_by: "Claude Code (Opus 5.6), cloud session, 2026-12-28: purpose, harness, analysis. Observed is filled in from the saved results of Jim's run."
date: 2026-12-28
---

# Publish one collection (issue #377)

## Purpose

`lr_publish_collection` sends one published collection to its service, after a yes for that collection. It is off until the user turns it on in the Plug-in Manager, and read-only mode does not have it [stated: Jim, 2026-12-28, the parity plan's decision on #377]. The question: does Lightroom publish that collection and no other, and does it say when it is done?

**Go rule** (proposed [inference]): **go** when every step below is as expected. **No-go** when anything is published without a yes, or another collection goes along.

## Harness

`npm run parity:session`, part `publish-377` (`engine/src/devtools/parity/session/publish-377.ts`), in the checks catalog, with a Hard Drive publish service. Nothing leaves the PC. Two photos are put into two published folders. Exactly one service may have both folders, and Jim says that it is the Hard Drive one; otherwise the part is skipped and nothing is published. Then:

1. With Publishing off, the tool is refused and both folders still wait.
2. With Publishing on, "AVG one" is shown, confirmed and published. "AVG two" must still wait, and the same yes must not work twice.
3. Jim says whether only "AVG one" is on the disk, and whether Lightroom opened a dialog.

## Observed

2026-12-28, Lightroom Classic 16.1, with publishing off, on ab57d06: asked for a real collection, `lr_publish_collection` refused with `PUBLISHING_OFF`; nothing was confirmed or published [reported from the run on Jim's PC by the parity lead thread]. Publishing itself (`publish-377` of `npm run parity:session`) is not run yet.

## Analysis

- [unverified] until the run: whether `publishNow` returns before the photos are sent, whether its callback comes, whether a service opens a dialog, and under which names `getPublishSettings` gives the export settings. The code works either way [inference].
- The callback says when Lightroom is done, not what failed [handle: issue #377, "SDK reference"], so the engine reads the publish status again and names what still waits.
- The switch is checked in the plugin, and no bridge command writes a setting [handle: `plugin/LrC-AVG.lrplugin/PublishNow.lua`, `Dispatch.lua`].
- `publishNow` sends the whole collection, so no yes is asked for while the status of one of its photos cannot be read. A GPS position that could not be read is told of, never taken for none [handle: `engine/src/mcp/tools-publish.ts`, `propose` and `locationNote`].
- Only a Hard Drive service is checked. A website's service may ask for a sign-in or behave in other ways.

## Verdict

Jim's.
