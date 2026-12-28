// lr_remove_people (GitHub issue #373): Lightroom's Distracting People, in two steps, and the proof. "find" has Lightroom mark
// the people in its own Remove tool, where the user looks at them: the SDK gives neither a count nor a place, so nothing
// about them is claimed here. "remove" needs the user's yes, takes a snapshot, has Lightroom remove them, and compares the
// photo before and after (metrics\change-map.ts): the picture shows exactly what was altered, and a warning says when that
// reaches a subject the caller boxed. The plugin's part is People.lua. On a photo with people all of it is [unverified] in
// Lightroom (docs\reports\phase11\PEOPLE-373.md).

import { changeMap, changedInside, type ChangeMap, type RegionBox } from "../metrics/index.js";
import { changePanels, type RenderedPreview } from "../preview/index.js";
import { AI_WRITE_TIMEOUT_MS } from "../sync/masks.js";
import { ToolError, toToolError } from "./errors.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { putBackUnless, supported } from "./tools-develop-panels.js";
import { DEVELOP_PLUGIN, developTool, leftOpenOn, leftOpenReason, realBudget, timeout, type Answer } from "./tools-develop.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type RemovePeopleArgs = { uuid: string; action: "find" | "remove"; confirm?: true | undefined; protect?: Array<{ label: string; box: RegionBox }> | undefined };

/** Below this % of the picture a change is taken for noise, as in a mask pass's change map (session\change-view.ts) [inference]. */
const LEAST_PCT = 0.01;
/** A protected box counts as reached from this % of its own area: the edge of a removal beside it may brush it [inference]. */
const TOUCHED_PCT = 0.5;
const SETTING = "Lightroom's Preferences have to allow generative AI features (Enable generative AI features), and the removal needs the internet";
const NOBODY = `Lightroom removed nothing: it found no distracting people, or gave no answer in time (should somebody still disappear later, the snapshot puts the photo back). ${SETTING}`;

const refused = (message: string): ToolError => new ToolError("INVALID_ARGUMENTS", `${message} Nothing was changed.`, false);

function find(ctx: ToolContext, args: RemovePeopleArgs): Promise<ToolOutput> {
  return run(ctx, "lr_remove_people", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_remove_people", DEVELOP_PLUGIN, "it drives the Develop module");
    // Not in a held view: the photo stays open, since the user looks at what Lightroom marked.
    return sessions.whenIdle("lr_remove_people", async () => {
      const open = leftOpenOn(ctx, args.uuid);
      if (open) throw new ToolError("SESSION_LEFT_OPEN", `Nothing was changed: ${leftOpenReason(open.session_id)}.`, false, { session_id: open.session_id });
      supported(ctx, (await ctx.deps.client.request("get_settings", { photo_uuid: args.uuid })).settings);
      await ctx.deps.client.request("select_photo", { uuid: args.uuid, in_develop: true }, timeout);
      const r = await ctx.deps.client.request("find_people", { photo_uuid: args.uuid }, timeout);
      if (!r.open) throw new ToolError("DETECTION_FAILED", `Lightroom could not look for people: ${r.error ?? "no reason given"}. ${SETTING}.`, true);
      const json = {
        uuid: r.uuid,
        status: "look_in_lightroom",
        found: null,
        settings_changed: r.changed,
        next: "Lightroom does not tell a plug-in whom it found. The photo is open in Develop with the Remove tool's Distracting People: ask the user to look at who is marked there. Nothing was removed. When they agree, call again with action remove, confirm true and protect.",
      };
      return { json, log: { changed: r.changed } };
    });
  });
}

type Proof = { json: Record<string, unknown>; image: Buffer };
/** What the two renders say was altered, and which protected subjects that reaches. */
async function prove(before: RenderedPreview, after: RenderedPreview, protect: NonNullable<RemovePeopleArgs["protect"]>): Promise<Proof> {
  const none = (reason: string): Proof => ({ image: after.jpeg, json: { proof: { shown: false, reason: `${reason}; the image is the photo as it is now` } } });
  const map: ChangeMap | null = await changeMap(before.jpeg, after.jpeg, { keepLone: true });
  if (!map) return none("the two renders differ in size");
  if (map.changed_pct < LEAST_PCT || !map.box) return none("no change shows in the picture");
  const { jpeg } = await changePanels(after.jpeg, map, { map: "ALTERED (RED)", after: "NOW" }, { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY });
  const touched = protect.map((p) => ({ label: p.label, changed_pct: changedInside(map, p.box) })).filter((p) => p.changed_pct >= TOUCHED_PCT);
  return {
    image: jpeg,
    json: {
      proof: { shown: true, changed_pct: map.changed_pct, box: map.box },
      protected: { checked: protect.length, touched },
      ...(touched.length > 0 ? { warning: `The removal altered ${touched.map((t) => `${t.changed_pct} % of the box of ${t.label}`).join(" and ")}. Show the user the picture and ask whether to keep it; the snapshot puts the photo back.` } : {}),
    },
  };
}

async function remove(ctx: ToolContext, args: RemovePeopleArgs): Promise<ToolOutput> {
  let image: Buffer | undefined;
  const render = (): Promise<RenderedPreview> => {
    ctx.deps.allowQuiet?.();
    return ctx.deps.previews.render({ longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: args.uuid });
  };
  const out = await developTool(ctx, "lr_remove_people", args, [args.uuid], "pre-people", realBudget(), async (uuid, before, name): Promise<Answer> => {
    supported(ctx, before);
    if (args.confirm !== true) throw refused("remove needs confirm: true, after the user saw who is marked in Lightroom and agreed.");
    if (!args.protect) throw refused("remove needs protect: the boxes of the people and things that must stay as they are, [] when there are none.");
    const was = await render();
    ctx.deps.allowQuiet?.();
    const { answered, ...r } = await ctx.deps.client.request("remove_people", { photo_uuid: uuid, snapshot_name: name }, { timeoutMs: AI_WRITE_TIMEOUT_MS });
    if (r.status === "unchanged") return { ...r, status: "nothing_removed", reason: answered ? `Lightroom finished and removed nothing: it found no distracting people. ${SETTING}` : NOBODY };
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

export const removePeople = (ctx: ToolContext, args: RemovePeopleArgs): Promise<ToolOutput> => (args.action === "find" ? find(ctx, args) : remove(ctx, args));
