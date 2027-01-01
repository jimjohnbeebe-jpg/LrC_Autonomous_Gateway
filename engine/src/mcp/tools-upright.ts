// lr_set_upright_guides (GitHub issue #309; upstream's set_upright_guides [upstream claim: Automaat/lightroom-mcp@c1cda03,
// HandlerUpright.lua]): Guided Upright from 2-4 guides drawn on the preview, on one photo or several (issue #364), between sessions, as the other
// Develop tools (tools-develop.ts developTool). The key names and the frame are params\upright.ts's; the plugin's
// Upright.lua writes, chooses Guided and waits. Seen in LrC 16.1 [handle: docs\reports\phase11\DEVELOP-309.md].

import type { BridgeClient } from "../bridge/index.js";
import { UPRIGHT_KEYS, transformOn, uprightIsNone, uprightNotTaken, uprightWrite, type SdkSettings, type UprightGuide } from "../params/index.js";
import { frameFor } from "../session/crop.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { toToolError } from "./errors.js";
import { DEVELOP_PLUGIN, developTool, realBudget } from "./tools-develop.js";
import type { Budget } from "./tools-files.js";
import type { ToolContext, ToolOutput } from "./tools-shared.js";
import { suggestGuides } from "./tools-upright-suggest.js";

type Item = { uuid: string; guides: UprightGuide[] };
/** One photo, or `items` with each its own guides (issue #364), or `suggest` for the guides of `uuids`. */
export type UprightGuidesArgs = { uuid?: string | undefined; guides?: UprightGuide[] | undefined; items?: Item[] | undefined; uuids?: string[] | undefined; suggest?: true | undefined };

const timeout = { timeoutMs: WRITE_TIMEOUT_MS };
const compare = [...UPRIGHT_KEYS];
const NONE = "Lightroom's correction for these guides is none (its Upright matrix is the identity), so the photo is not straightened: look at a new preview. Unless the guides were already level or plumb, they are too alike or Lightroom did not use them all; read them again.";

/** Straightening can leave white wedges at the edges, as on Gemini's building, until Constrain Crop is on [handle: docs\reports\phase11\QA-1.11.0.md, Gemini's problem photos run]. */
const EDGES = 'The straightened picture may now have white edges: look at a new preview. lr_set_develop_settings with {"CropConstrainToWarp": 1} (Constrain Crop in the Transform panel) crops them away, which also takes a little of the picture: tell the user.';

/** The photo put back from `snapshot`: what it reads then, and how the sentence about it ends. */
async function putBack(client: BridgeClient, uuid: string, snapshot: { id: string; name: string }, now: SdkSettings): Promise<{ read_back: SdkSettings; said: string }> {
  try {
    const back = await client.request("apply_snapshot", { photo_uuid: uuid, snapshot_id: snapshot.id, restore_view: true, put_back: true }, timeout);
    return { read_back: back.read_back, said: "the photo was put back from the snapshot (`changed` names anything that still differs)" };
  } catch (err) {
    return { read_back: now, said: `putting the photo back failed too (${toToolError(err).message}): lr_apply_snapshot with id ${snapshot.id} puts it back` };
  }
}

export function setUprightGuides(ctx: ToolContext, args: UprightGuidesArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const { client } = ctx.deps;
  if (args.suggest) return suggestGuides(ctx, args.uuids ?? [], budget);
  const guidesOf = new Map((args.items ?? [{ uuid: args.uuid as string, guides: args.guides as UprightGuide[] }]).map((i) => [i.uuid, i.guides]));
  return developTool(ctx, "lr_set_upright_guides", args, [...guidesOf.keys()], "pre-upright", budget, async (uuid, before, name) => {
    const frame = await frameFor(before, () => client.request("get_context", { photo_uuid: uuid }));
    const write = uprightWrite(frame, guidesOf.get(uuid) as UprightGuide[]);
    // Guides stored with no correction are written again, not called unchanged.
    if (uprightNotTaken(write, before).length === 0 && !uprightIsNone(before)) return { uuid, status: "unchanged", reason: "The photo already has these guides", read_back: before, ms: 0, compare };
    const on = transformOn(before);
    const warnings = on.length === 0 ? [] : [`Transform was already on (${on.join(", ")}), so a preview of the photo was already warped. The guides were taken as if read from an unwarped preview: if they were not, put the photo back, turn Transform off, take a new preview and read them again.`];
    const { computed, wrote, ...r } = await client.request("set_upright_guides", { photo_uuid: uuid, ...write, history_name: `AVG upright guides ${name.slice(-6)}`, snapshot_name: name }, timeout);
    const warned = (all: string[]) => ({ compare, ...(all.length > 0 ? { warnings: all } : {}) });
    const extra = warned(warnings);
    if (!wrote) return { ...r, ...extra };
    const not_taken = [...new Set([...uprightNotTaken(write, r.read_back), ...(computed ? [] : [write.transform])])];
    if (r.status === "set" && not_taken.length === 0) return { ...r, ...(uprightIsNone(r.read_back) ? warned([...warnings, NONE]) : { ...extra, ...(r.read_back["CropConstrainToWarp"] === 1 ? {} : { edges_note: EDGES }) }) };
    const why = r.status === "failed" ? (r.reason ?? "Lightroom failed") : `Lightroom did not take ${not_taken.join(", ")}`;
    const hint = r.status === "set" && !computed ? ` (${write.transform} is the correction Lightroom computes: bring Lightroom to the front and try again)` : "";
    if (!r.snapshot) return { ...r, ...extra, status: "not_taken", not_taken, reason: `${why}${hint}; there is no snapshot to put the photo back from` };
    const { read_back, said } = await putBack(client, uuid, r.snapshot, r.read_back);
    return { ...r, ...extra, status: "not_taken", not_taken, reason: `${why}${hint}; ${said}`, read_back };
  }, { plugin: DEVELOP_PLUGIN, why: "it drives the Develop module" }).then((out) => {
    const left = out.json["not_yet"] as string[] | undefined;
    return left ? { ...out, json: { ...out.json, next: `Time is up for this call: call again with only the items whose uuid is in not_yet (${left.length}).` } } : out;
  });
}
