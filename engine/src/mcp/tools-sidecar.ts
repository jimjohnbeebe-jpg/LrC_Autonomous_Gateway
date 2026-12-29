// lr_read_sidecar (GitHub issue #399): what the .xmp beside a raw says, and where it and the catalog differ. It reads and
// writes nothing, on disk or in the catalog: changing and restoring sidecars were left out [stated: Jim, 2026-12-29,
// choice A, through the parity lead thread]. library\sidecar-file.ts reads the file, presets\sidecar.ts compares.

import { CALL_BUDGET_MS, KEYWORD_SEPARATOR, SidecarError, expandHome, readSidecars, type RawSidecars } from "../library/index.js";
import type { SdkSettings } from "../params/index.js";
import { compareDevelop, compareMetadata, developInFile, metadataInFile, sidecarProps, writtenBy, type SidecarProps } from "../presets/index.js";
import { UNANSWERED } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import { readMetadata } from "./tools-metadata.js";
import { run, type ToolContext, type ToolOutput } from "./tools-shared.js";

const TOOL = "lr_read_sidecar";
export type ReadSidecarArgs = { uuids?: string[] | undefined; files?: string[] | undefined };
type Row = Record<string, unknown>;
type Failed = Row & { code: string; message: string };

/** The files as the answer shows them, and the .xmp's properties; `props` is null without an .xmp. Throws SidecarError on one that is no XMP. */
function opened(photo: string, s: RawSidecars): { shown: Row; props: SidecarProps | null } {
  if (s.xmp === null) return { shown: { xmp: null, acr: s.acr }, props: null };
  const { text, ...file } = s.xmp;
  let props: SidecarProps;
  try {
    props = sidecarProps(text);
  } catch (err) {
    throw new SidecarError("SIDECAR_UNREADABLE", `${file.path} could not be read: ${(err as Error).message}`);
  }
  const { made_for, ...by } = writtenBy(props);
  const other = made_for !== null && made_for.toLowerCase() !== photo.split(".").pop()?.toLowerCase();
  return { shown: { xmp: { ...file, ...by, ...(other ? { made_for } : {}) }, acr: s.acr }, props };
}

const failure = (about: Row, err: unknown): Failed => {
  if (err instanceof SidecarError) return { ...about, code: err.code, message: err.message };
  const e = toToolError(err);
  return { ...about, code: e.code, message: e.message };
};

async function inspected(ctx: ToolContext, file: string): Promise<Row> {
  const photo = expandHome(file);
  const { shown, props } = opened(photo, await readSidecars(photo));
  return { file: photo, ...shown, ...(props ? { develop: developInFile(ctx.deps.map, props), metadata: metadataInFile(props) } : {}) };
}

async function comparedPhoto(ctx: ToolContext, uuid: string): Promise<Row> {
  const read = await readMetadata(ctx, [uuid], Infinity, true);
  const photo = read.photos[0];
  if (photo === undefined) throw new ToolError(read.failed[0]?.code ?? "PHOTO_NOT_FOUND", read.failed[0]?.message ?? "Lightroom gave no answer for this photo.", false);
  const file = String(photo["path"] ?? "");
  const { shown, props } = opened(file, await readSidecars(file));
  const about = { uuid, file, ...(photo["virtual_copy"] === true ? { virtual_copy: true, copy_name: photo["copy_name"] ?? null } : {}), catalog_last_edit: photo["last_edit_time"] ?? null, ...shown };
  if (props === null) return { ...about, verdict: "no_sidecar" };
  const develop = compareDevelop(ctx.deps.map, props, (photo["develop"] as { sdk: SdkSettings }).sdk, shown["acr"] !== null);
  const metadata = compareMetadata(metadataInFile(props), photo, KEYWORD_SEPARATOR);
  const verdict = develop.verdict === "different" || metadata.differences.length > 0 ? "different" : develop.verdict;
  return { ...about, verdict, develop, metadata };
}

export async function readSidecar(ctx: ToolContext, args: ReadSidecarArgs, budget = { now: Date.now, ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, TOOL, args, async () => {
    const inCatalog = args.uuids !== undefined;
    const asked = args.uuids ?? args.files ?? [];
    if (inCatalog) await ctx.deps.ensureBridge();
    const deadline = budget.now() + budget.ms;
    const photos: Row[] = [];
    const failed: Failed[] = [];
    let done = 0;
    for (const one of asked) {
      if (done > 0 && budget.now() >= deadline) break;
      try {
        photos.push(await (inCatalog ? comparedPhoto(ctx, one) : inspected(ctx, one)));
      } catch (err) {
        if (UNANSWERED.has(toToolError(err).code)) throw err; // Lightroom is gone or busy: the next photo would only wait as long
        failed.push(failure(inCatalog ? { uuid: one } : { file: one }, err));
      }
      done++;
    }
    const not_read = asked.slice(done);
    return { json: { photos, failed, ...(not_read.length > 0 ? { not_read } : {}) }, log: { returned: photos.length, failed: failed.length, not_read: not_read.length } };
  });
}
