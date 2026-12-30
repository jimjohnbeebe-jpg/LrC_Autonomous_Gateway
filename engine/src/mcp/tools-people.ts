// lr_remove_people (GitHub issue #373): Lightroom's Distracting People, and the proof. The SDK gives neither a count nor a
// place of the people it finds, so the user is told that they cannot be shown, and says yes to that; then the plugin finds
// and removes them in one command (People.lua says why not in two). The photo is compared before and after
// (metrics\change-map.ts): the picture shows exactly what was altered, and a warning says when that reaches a subject the
// caller boxed. It is rendered only once the plugin has closed the Remove tool and Lightroom answers promptly. On a photo
// with strangers it worked each time on Lightroom 16.1, once with three people protected (docs\reports\phase11\PEOPLE-373.md "Run 5" to "Run 7").

import { changeMap, changedInside, type ChangeMap, type RegionBox } from "../metrics/index.js";
import { changePanels, type RenderedPreview } from "../preview/index.js";
import { AI_WRITE_TIMEOUT_MS } from "../sync/masks.js";
import { ToolError, toToolError } from "./errors.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { putBackUnless, supported } from "./tools-develop-panels.js";
import { developTool, realBudget, type Answer } from "./tools-develop.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type RemovePeopleArgs = { uuid: string; confirm?: true | undefined; protect?: Array<{ label: string; box: RegionBox }> | undefined };

/** Below this % of the picture a change is taken for noise, as in a mask pass's change map (session\change-view.ts) [inference]. */
const LEAST_PCT = 0.01;
/** A protected box counts as reached from this % of its own area: the edge of a removal beside it may brush it [inference]. */
const TOUCHED_PCT = 0.5;
const SETTING = "Lightroom's Preferences have to allow generative AI features (Enable generative AI features), and the removal needs the internet";
const NOBODY = `Lightroom removed nothing: it found no distracting people, or gave no answer in time (should somebody still disappear later, the snapshot puts the photo back). ${SETTING}`;

const refused = (message: string): ToolError => new ToolError("INVALID_ARGUMENTS", `${message} Nothing was changed.`, false);

type Proof = { json: Record<string, unknown>; image: Buffer };
/** What the two renders say was altered, and which protected subjects that reaches. */
async function prove(before: RenderedPreview, after: RenderedPreview, protect: NonNullable<RemovePeopleArgs["protect"]>): Promise<Proof> {
  const none = (reason: string): Proof => ({ image: after.jpeg, json: { proof: { shown: false, reason: `${reason}; the image is the photo as it is now` } } });
  const map: ChangeMap | null = await changeMap(before.jpeg, after.jpeg, { proof: true });
  if (!map) return none("the two renders differ in size");
  if (map.changed_pct < LEAST_PCT || !map.box) return none("no change shows in the picture");
  const { jpeg } = await changePanels(after.jpeg, map, { map: "ALTERED (RED)", after: "NOW" }, { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY });
  const touched = protect.map((p) => ({ label: p.label, changed_pct: changedInside(map, p.box) })).filter((p) => p.changed_pct >= TOUCHED_PCT);
  return {
    image: jpeg,
    json: {
      proof: { shown: true, changed_pct: map.changed_pct, box: map.box, ...(map.left_out.marks > 0 ? { specks_left_out: map.left_out } : {}) },
      protected: { checked: protect.length, touched },
      ...(touched.length > 0 ? { warning: `The removal altered ${touched.map((t) => `${t.changed_pct} % of the box of ${t.label}`).join(" and ")}. Show the user the picture and ask whether to keep it; the snapshot puts the photo back.` } : {}),
    },
  };
}

export async function removePeople(ctx: ToolContext, args: RemovePeopleArgs): Promise<ToolOutput> {
  let image: Buffer | undefined;
  const render = (): Promise<RenderedPreview> => {
    ctx.deps.allowQuiet?.();
    return ctx.deps.previews.render({ longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: args.uuid });
  };
  const out = await developTool(ctx, "lr_remove_people", args, [args.uuid], "pre-people", realBudget(), async (uuid, before, name): Promise<Answer> => {
    supported(ctx, before);
    if (args.confirm !== true) throw refused("This needs confirm: true. Lightroom does not tell whom it takes for distracting, so say so to the user and ask whether it may remove them; the picture afterwards shows what was altered, and the snapshot puts the photo back.");
    if (!args.protect) throw refused("This needs protect: the boxes of the people and things that must stay as they are, [] when there are none.");
    const was = await render();
    ctx.deps.allowQuiet?.();
    const { answered, closed, calm, nobody, ...r } = await ctx.deps.client.request("remove_people", { photo_uuid: uuid, snapshot_name: name }, { timeoutMs: AI_WRITE_TIMEOUT_MS });
    if (!closed || !calm) {
      const why = closed ? "Lightroom did not answer promptly afterwards" : "Lightroom's Remove tool did not close";
      return { ...r, restart_lightroom: true, proof: { shown: false, reason: `${why}, so nothing was rendered` }, warning: `${why}. Do nothing more in Lightroom now: ask the user to look at it and restart it. ${r.status === "applied" ? "The photo was changed; its snapshot puts it back." : "No removal was stored."}` };
    }
    if (r.status === "unchanged") return { ...r, status: "nothing_removed", reason: nobody ? `Lightroom says that it found no distracting people in this photo. If there are strangers in it, try once more: it may have needed longer to look. ${SETTING}` : answered ? `Lightroom finished and removed nothing: it found no distracting people. ${SETTING}` : NOBODY };
    if (r.status !== "applied") return putBackUnless(ctx, before, (s) => s, r, null);
    try {
      const { json, image: shown } = await prove(was, await render(), args.protect);
      image = shown;
      return { ...r, ...json };
    } catch (err) {
      return { ...r, proof: { shown: false, reason: `the photo was changed, but it could not be rendered for the comparison: ${toToolError(err).message}` } };
    }
  });
  return image ? { ...out, image } : out;
}
