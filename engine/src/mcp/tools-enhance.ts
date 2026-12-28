// GitHub issue #422: lr_set_enhance, Raw Details and Super Resolution through the plugin's Enhance.lua, as the other Develop
// panel tools (tools-develop-panels.ts): between sessions, photo by photo, a snapshot first, judged here by the panel and the
// stored settings. And lr_check_print_size, which reads and advises (print-size.ts). lr_apply_denoise stays a tool of its own.

import { cropDiffers, cropShare, differingSettings } from "../params/index.js";
import { AI_WRITE_TIMEOUT_MS } from "../sync/masks.js";
import { ToolError } from "./errors.js";
import { CM, doubled, printCheck, type PrintCheck, type Size } from "./print-size.js";
import { photoSize } from "./tools-context.js";
import { both, putBackUnless, supported } from "./tools-develop-panels.js";
import { developTool, realBudget } from "./tools-develop.js";
import type { Budget } from "./tools-files.js";
import { run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SetEnhanceArgs = { uuids: string[]; option: "raw_details" | "super_resolution"; active: boolean };
export type CheckPrintSizeArgs = { uuid: string; width: number; height: number; unit?: "in" | "cm" | undefined; viewing_distance?: number | undefined };

const LABEL = { raw_details: "Raw Details", super_resolution: "Super Resolution" } as const;

/** The photo's pixels as Lightroom would export them; never the catalog's width and height, which Super Resolution leaves as they were. */
async function pixels(ctx: ToolContext, uuid: string): Promise<Size | null> {
  const size = photoSize(await ctx.deps.client.request("get_context", { photo_uuid: uuid }));
  return size?.from === "croppedDimensions" ? { width: size.width, height: size.height } : null;
}

export function setEnhance(ctx: ToolContext, args: SetEnhanceArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const { uuids, option, active } = args;
  return developTool(ctx, "lr_set_enhance", args, uuids, "pre-enhance", budget, async (uuid, before, name) => {
    supported(ctx, before);
    const was = option === "super_resolution" ? await pixels(ctx, uuid) : null;
    const { before: had = null, after: has = null, ...r } = await ctx.deps.client.request("set_enhance", { photo_uuid: uuid, snapshot_name: name, option, active }, { timeoutMs: AI_WRITE_TIMEOUT_MS });
    // "unchanged" is judged only after a snapshot, that is after a write (putBackUnless).
    const missing = has?.[option] !== active ? `${LABEL[option]} ${active ? "on" : "off"}` : r.status === "unchanged" ? "the change the Develop panel showed" : null;
    const touched = differingSettings(before, r.read_back);
    const out = await putBackUnless(ctx, before, (s) => (touched.length > 0 ? touched.map((k) => s[k] ?? null) : s), r, missing);
    const asItStood = out["put_back"] === true || (r.snapshot === undefined && r.status !== "applied");
    const after = asItStood ? had : out["put_back"] === false ? null : has;
    const size = option === "super_resolution" && out.status === "applied" ? { pixels: { before: was, after: await pixels(ctx, uuid) } } : {};
    return { ...out, ...size, ...both({ enhance: { before: had, after } }) };
  });
}

const shown = (inches: number, unit: "in" | "cm"): number => Math.round(inches * (unit === "cm" ? CM : 1) * 10) / 10;
const text = (s: Size, unit: "in" | "cm"): string => `${shown(s.width, unit)} x ${shown(s.height, unit)} ${unit}`;

function advice(c: PrintCheck, on: boolean, unit: "in" | "cm"): string {
  const print = text(c.print, unit);
  const have = `At ${print} the photo gives ${c.ppi} pixels per inch; ${c.needed_ppi} are enough seen from ${shown(c.distance, unit)} ${unit}.`;
  if (c.verdict === "enough") {
    if (!on) return `${have} Super Resolution is not needed.`;
    return `${have} Super Resolution is on; ${c.enough_without ? "the photo would do without it, which also leaves Denoise free to use" : "leave it on, the photo would not do without it"}.`;
  }
  if (on) return `${have} Super Resolution is on already and cannot be applied twice. The largest print of this shape is ${text(c.largest, unit)}, or a print seen from farther away.`;
  const excludes = "Lightroom does not allow Super Resolution and Denoise together: on a noisy photo the user chooses one.";
  if (c.verdict === "super_resolution") return `${have} Super Resolution doubles that to ${c.ppi * 2}, which is enough: lr_set_enhance option super_resolution, after the user agrees. ${excludes}`;
  return `${have} Super Resolution would double that to ${c.ppi * 2}, still too few. The largest print of this shape is ${text(c.largest, unit)}, with Super Resolution ${text(c.largest_doubled, unit)}, or a print seen from farther away. ${excludes}`;
}

export function checkPrintSize(ctx: ToolContext, args: CheckPrintSizeArgs): Promise<ToolOutput> {
  return run(ctx, "lr_check_print_size", args, async () => {
    const { client } = ctx.deps;
    await ctx.deps.ensureBridge();
    const photo = await client.request("get_context", { photo_uuid: args.uuid });
    if (photo["file_format"] === "VIDEO") throw new ToolError("VIDEO_NOT_SUPPORTED", "This is a video.", false);
    const size = photoSize(photo);
    // The catalog's width and height leave out the crop and Super Resolution, so they are no answer here (Greptile, PR #452).
    if (size?.from !== "croppedDimensions") throw new ToolError("NO_PHOTO_SIZE", "Lightroom did not give this photo's size as cropped, so nothing can be said about a print.", true);
    const sdk = (await client.request("get_settings", { photo_uuid: args.uuid })).settings;
    const catalog = photoSize({ width: photo["width"], height: photo["height"] });
    const on = catalog !== null && doubled(size, catalog, cropShare(sdk));
    const unit = args.unit ?? "in";
    const inches = (v: number): number => (unit === "cm" ? v / CM : v);
    const check = printCheck(size, { width: inches(args.width), height: inches(args.height) }, args.viewing_distance === undefined ? undefined : inches(args.viewing_distance));
    const { ppi, needed_ppi, cut_pct } = check;
    const verdict = on && check.verdict === "super_resolution" ? "too_few" : check.verdict; // it cannot be doubled twice
    const json = {
      uuid: args.uuid, verdict, ppi, needed_ppi, cut_pct,
      pixels: { width: size.width, height: size.height },
      super_resolution_on: on,
      cropped: cropDiffers(sdk, {}),
      largest_print: { now: text(check.largest, unit), ...(on ? {} : { with_super_resolution: text(check.largest_doubled, unit) }) },
      advice: advice(check, on, unit) + (cut_pct > 1 ? ` The photo and the paper have different shapes: filling the paper cuts ${cut_pct} % of the photo off.` : ""),
    };
    return { json, log: { verdict, ppi, needed_ppi } };
  });
}
