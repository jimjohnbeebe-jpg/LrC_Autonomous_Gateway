// lr_help and the server instructions (engine 0.35.0, hands-on batch 1): how sessions, passes, previews and metrics work,
// in one place, so lr_begin_session's description can stay short. Mechanics only; the craft is the AI's
// [stated: Jim, 2026-10-16, "Guidance stays light ('suggested', 'for example', no numeric targets)"].
// The clip_baseline, Variants, precedence and pipeline text moved here from lr_begin_session's description.
// Item 3's "downscaling understates clipping at print size" is [inference]; "clip at export resolution" is tracked in issue #159.

import { describeGuard } from "./catalog-guard.js";
import { UNLOCK_STEPS } from "./errors.js";
import { FRAME, MEASURED, noArgs, type ToolDef } from "./defs-shared.js";
import { describeProfile, describeReadOnly } from "./profiles.js";
import { DEFAULT_LONG_EDGE, EXPORT_MAX_LONG_EDGE } from "./tools-shared.js";

/** Issue #396. The rough scale is guidance, not a CIE rule [inference]; the skin example is computed [handle: tests\metrics-delta-e.test.ts "a plain +0.3 EV"]. */
const REGION_COLOR =
  "A region (lr_set_regions) also has `lab`, the color (each channel's median, as CIE L*a*b*, D65) of one small, even patch the engine picks in its box (`patch`, the same on every pass; chosen again when a lens profile correction moved the picture), and every lr_step and mask pass reports " +
  "`delta_metrics.regions[].delta_e_00`, the CIEDE2000 difference of that color: `pass` against the photo just before the pass, `baseline` against the photo when " +
  "lr_set_regions was last called (each call sets every region's baseline again; in Variants mode each copy has its own; lr_crop clears the regions). A pass that was undone reads about 0 from the pass before, " +
  "since the photo was put back; an lr_probe result has only `pass`, against the photo before the probe. Both hold " +
  "`total`, the whole difference, and `color`, the same without its lightness term. Making a region brighter or darker on purpose raises `total` far more than `color`, so " +
  "read `color` to see whether skin, a product or a fabric kept its color. As rough guidance, not a CIE rule: under 1 is hard to see, 1-2 shows side by side, " +
  "2-5 is noticeable, over 5 is plain. The number is for that patch, not the whole box: a change elsewhere in the box may not show, and a box too small for a patch (under 16 px a side) is measured whole. " +
  "It is a measurement for you to judge; it undoes a pass only for a region with `max_delta_e` (a limit on `baseline.color` that you choose) or `preserve` (hue and saturation of the whole box). " +
  "To compare one color across photos, such as a person's skin or a dress, use lr_get_photo_stats with `color_boxes`: it checks consistency between your photos, never against an ideal tone.";

export const HELP_TEXT = [
  "LrC-AVG: how it works. The mechanics are below; how to edit the photo (the craft) is left to the AI.",
  "",
  "1. Sessions. lr_begin_session starts a session on the photo selected in Lightroom and returns its session_id; every " +
    "session tool takes that session_id, which may be left out while the session is open. One session at a time: it stays open until lr_end_session (accept, revert or " +
    "abandon). The session has a pass cap, max_passes (after pass 0); `cap_reached` in an lr_step result means no pass is left.",
  "",
  "2. What uses a pass. Each lr_step, each mask create, edit or delete (lr_create_mask, lr_edit_mask, lr_delete_mask), and each lr_crop " +
    "uses one pass, an undone one included. A rename alone (lr_edit_mask with only mask_id and name) uses no pass. " +
    "lr_probe, lr_set_regions, lr_list_masks, lr_get_preview and lr_get_metrics use none. An lr_step that Lightroom takes only " +
    "in part (WRITE_NOT_TAKEN, FEATURE_UNAVAILABLE) is undone whole and uses no pass (`details.undone`). The B&W mixer " +
    "(bw.red … bw.magenta) is there only on a black-and-white photo: set a monochrome camera_profile in an earlier step.",
  "",
  `3. Previews. Session previews are ${DEFAULT_LONG_EDGE} px on the long edge by default: downscaling averages pixels, so ` +
    `they understate clipping and fine detail at print size. lr_begin_session with \`measure_long_edge\` (up to ${EXPORT_MAX_LONG_EDGE}) measures ` +
    "every render of the session at that size, clipping and guardrails included, while you still see long_edge. " +
    "lr_get_preview with `region` exports the photo " +
    "larger and returns a crop of that box, for finer detail (sharpness, noise, fringing). Its `metrics` describe the whole " +
    "export (`metrics_scope` \"frame\") and `crop_metrics` the requested box, measured at export resolution. " +
    "For browsing, lr_get_preview with `quality` \"fast\" returns Lightroom's cached preview (quick, possibly stale), and " +
    "lr_get_photo_stats measures up to 20 photos at once. A pass that changed sharpening or noise and lowered `sharpness` " +
    "markedly gets an `advisory` row (limit \"sharpness\"): look at a crop. " +
    `Every point and box a tool takes or gives (\`region\`, lr_set_regions, mask geometry, points and people's boxes) is in ${FRAME}.`,
  "",
  `4. Metrics. ${MEASURED} ${REGION_COLOR} On a photo with HDR on (\`hdr\` in the result) they are those of its SDR version, never of the brighter HDR picture; lr_set_hdr has the SDR sliders.`,
  "",
  "5. Settings at begin. To the user, call pass 0 \"the starting settings\", never \"pass 0\" (fields such as pass0_applied are for you; History shows the step as \"pass 0/N\"). Pass 0 is one History step with the intent's camera profile (or `profile`), lens corrections and " +
    "set values and priors (a look's `set` value is written as given; a numeric prior is added to the photo's value; later passes may undo either); without an intent it writes no profile or priors (only `profile` " +
    "when given). `target.pipeline` and `target.white_balance_unit` say how the photo's temperature and tint work " +
    "(lr_get_active_photo_context); pass 0 takes the intent's profile and priors for that pipeline (`profile.raw` or " +
    "`profile.rendered`, `priors` plus `priors_by_pipeline`). " +
    "clip_baseline (the argument, else the intent's; off by default; `clip_baseline` in the result): when on, pass 0, while " +
    "clipping is over a limit, pulls whites/highlights/exposure or blacks/shadows/exposure back in fixed steps until under, at " +
    "most 8 (\"… baseline k\"), and later passes correct clipping they did not cause. When off, clipping is measured and left " +
    "as it is, and a pass corrects only the clipping it caused. A limit still over is `unmet` in guardrail_actions. " +
    "The high end counts blown tone (clip_high_tone_pct, two or more channels); clipping in one channel alone (a saturated colour) " +
    "moves no slider and is an `advisory` row naming the channel: judge it yourself, for example with that hue's HSL luminance or saturation. " +
    "The session's numbers (max passes, variant count, clipping limits, decay, preview size and quality) come from the " +
    "arguments, then (clipping limits only) the intent, then the user's settings page in Lightroom, then the defaults; " +
    "`session_settings` in the begin result says where each came from.",
  "",
  "Variants mode (mode \"variants\", an intent with variants; select the master, not a virtual copy): the engine makes " +
    "virtual copies \"AVG <intent> A\", \"… B\" (and \"… C\") and runs pass 0 on each with the intent's priors plus that " +
    "variant's (History \"AVG <id> A pass 0/N\"); it returns `variants` (each copy's settings and metrics) and a contact " +
    "sheet of the copies side by side as the image, and leaves the master as it is. Then one lr_step per copy " +
    "(target \"A\", …), the user picks with lr_select_variant, and the remaining passes go to the pick.",
  "",
  "Looking back. lr_review_renders shows the original and any passes side by side from the engine's memory, during an edit or after it, " +
    "without Lightroom. When the user likes the color of one pass and the tone of another, lr_step `from_passes` writes that as one pass.",
  "",
  "6. Masks. A suggested name style is \"N. Subject - Purpose\", for example \"4. Lone Juniper - Foliage Separation\"; any " +
    "clear name works.",
  "",
  "7. Logs. lr_begin_session and lr_end_session return `log_path`, the session's provenance log; lr_get_session_log reads " +
    "it. `notes` at begin keeps the user's request in their own words in the log. `start_off_zero` in the begin result lists " +
    "the sliders found off zero when the session started: these may be import defaults or earlier edits.",
  "",
  "8. Errors. Errors are {code, message, recoverable, details?}. A recoverable error says what to do, for example " +
    "SESSION_NOT_ACTIVE names the open session in `details.open_session_id`; recoverable false means change the call first.",
  "",
  "9. An AI mask Lightroom has not finished (LIGHTROOM_STUCK, AI_UPDATE_PENDING). Lightroom's AI mask is still computing: the " +
    "session stays open and writes, renders and reverts nothing; the HUD shows the time waited (m:ss). These errors say recoverable " +
    "false, but they end when Lightroom's result shows: the session then goes on; nothing else frees it. Lightroom does not notify you: " +
    "when the user says to go on, call lr_step, lr_end_session or lr_create_mask with a linear or radial kind (not the same AI mask " +
    "again, which would add a second one); each call checks. Tell the user to wait, or to press Abort in the Deck: it puts the photo " +
    "back if the result has shown, and otherwise ends the edit as it is, says the photo was NOT put back and names the snapshot that puts it back. " +
    "Abort also works during lr_create_mask's wait (up to 5 minutes): the wait ends within a few seconds and the call fails with " +
    "SESSION_ENDED, which says the same; do not call lr_create_mask again then. Lightroom may still be finishing that mask: the user " +
    "waits until its shape shows in Lightroom before clicking the snapshot or starting a new session. " +
    "A Lightroom restart also works: the engine then puts the photo back and ends the session (later calls naming it get SESSION_ENDED). " +
    "For the rest of the session prefer linear or radial masks to AI masks. AI_MASK_FAILED (Lightroom's update over, no result " +
    "within the wait) is different: the user saves their work and restarts Lightroom.",
  "",
  "10. \"The current collection\". The user changes collections and photos at any time. For \"current\", \"active\" or \"this\" collection, first read " +
    "`active_sources` (lr_get_catalog_info, which needs no photo selected), tell the user its name, then get its photos once with lr_search_photos and its id as " +
    "collection_id, and work on those uuids, so that a later change of collection does not change the request. Read it again for each new request; never go by an " +
    "earlier one. When it is not one collection (several, a set, a folder), say so and ask. When a result has `active_photo_note` or `selection_note`, say which " +
    "photo is active and ask before you change it.",
  "",
  "11. \"Make these look like that one\". Read the reference with lr_get_metadata (`raw` true), then call lr_sync_series with its `develop.settings` as " +
    "source.settings, the other photos as targets, adaptive_exposure false, and parameter_mask [\"basic_tone\", \"tone_curve\", \"hsl\", \"grading\", \"effects\", " +
    "\"bw\", \"calibration\", \"camera_profile\"]: white balance, sharpening and noise, lens corrections, crop and masks stay each photo's own. Tell the user what " +
    "`not_transferable` lists (a raw reference on JPEG photos), and that the reference's masks were not copied if it has any.",
  "",
  "12. Approved catalogs. The user can list the catalogs LrC-AVG may change, on its Plug-in Manager page in Lightroom. In any other catalog every tool " +
    "that can change something, exports included, is refused whole with CATALOG_NOT_ALLOWED, and the tools that only read work. `approved_catalogs` here and in " +
    "lr_get_catalog_info say what is on the list. You cannot change it: tell the user which catalog is open and where the list is, and do not look for another way.",
  "",
  "13. Locked photos. A photo or virtual copy can be locked against AI edits: the user does it in Lightroom's Metadata panel (LrC-AVG view, AI edits), or you do with " +
    "lr_lock_photos when they ask. `edit_protected` true marks one. Every tool that edits, resets, syncs to, rotates or removes it answers EDIT_PROTECTED; reading, exports, ratings, " +
    "keywords and other metadata still work, and so do the user's own edits and Undo. You cannot unlock, and must not offer to. Give the user the steps. " + UNLOCK_STEPS + " Or edit a new virtual " +
    "copy, which is not locked.",
  "",
  "14. Memory. The user can ask you to remember a standing preference (\"remember that I never want crushed blacks on portraits\"): save it with lr_remember, in their words, only on their word. " +
    "What applies comes back by itself in a `memory` field, on lr_begin_session for that edit and every few minutes on the tools of each kind of work. " +
    "Before an import, an export or a look through a card that the user leaves to habit (\"from my usual card\"), read lr_get_memory (stage \"files\") first, and ask only for what it does not say. " +
    "Follow those preferences unless this request says otherwise, and say so in a few words when one changed what you did. Never store your own guess about their taste. " +
    "lr_review_memory shows the user everything remembered and forgets one on their word. " +
    "The engine also learns from the user's hands: it counts the sliders they move in Lightroom after your passes, and when one is moved the same way in most of the edits of one kind that the user kept (one look, a category of looks, or all edits: the narrowest kind those edits cover), " +
    "an accepted lr_end_session carries `memory_proposals` (lr_review_memory lists them too). Tell the user what was found in the words of `in_words`, with the numbers, and ask; settle it with lr_review_memory accept or decline, only on their answer. " +
    "An accepted one comes back as `learned` on lr_begin_session: the edit has already started that slider that much away from the look's starting point, so keep to that side and do not edit it back. " +
    "The engine also counts how the user has imports, exports and looks through a card done: the folders, naming, formats and presets, never which photos. When the last calls of one kind were done the same way, that call's result carries `memory_proposals` in the same way; " +
    "after the user's yes it is a habit, which lr_get_memory gives with `arguments` to pass on when the user says \"as usual\" (`ask_for` names what to ask for each time), and the tools of that kind of work name in `memory.habits`. What this request says always wins over a habit.",
].join("\n");

/** The server's instructions (MCP initialize result): a pointer to lr_help, kept short. */
export const INSTRUCTIONS =
  "LrC-AVG edits the photo selected in Lightroom Classic with native Develop settings, one measured pass at a time.\n" +
  "Call lr_help once for how sessions, passes, previews and metrics work.\n" +
  "For \"the current collection\", first read active_sources with lr_get_catalog_info.\n" +
  "The user's request comes first; intents and suggestions are starting points.\n" +
  "When the user asks for an edit without naming an intent, you may offer 2-3 fitting looks from lr_list_intents, or none.";

export const HELP_DEFS: ToolDef[] = [
  {
    name: "lr_help",
    groups: ["core"],
    title: "How LrC-AVG works",
    description:
      "Explain how LrC-AVG works: sessions and session_id, what uses a pass, previews and region previews, the metrics, " +
      "Variants mode, clipping guardrails, mask names, logs and errors, the tool profile in force (`tool_profile`) and whether read-only mode is on (`read_only`), and the catalogs the user lets LrC-AVG change (`approved_catalogs`). Touches nothing.",
    schema: noArgs,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    // `approvedCatalogs` is absent on the stub Tools some tests pass. Otherwise static text, so it returns here and not through Tools: the call is not in the tool log.
    run: async (tools) => ({ json: { help: HELP_TEXT, tool_profile: describeProfile(), read_only: describeReadOnly(), approved_catalogs: (await tools.approvedCatalogs?.()) ?? describeGuard(null) } }),
  },
];
