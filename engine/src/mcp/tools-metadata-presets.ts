// Metadata presets (GitHub issue #309 group 1; plugin MetadataPresets.lua): lr_list_presets kind "metadata" and
// lr_apply_metadata_preset. Only an id from the current listing is sent, and the plugin checks it again. The apply
// writes one photo per command between sessions (SessionManager.whenIdle), as lr_set_iptc does.
// Issue #330: what a preset sets, read from its file (library\metadata-presets.ts), in the listing and in a dry run, and
// lr_create_metadata_preset, whose file the plugin writes: Lightroom's own process, so whichever program runs the engine,
// a Windows app package included (issue #182), the file is where Lightroom looks.

import { existsSync } from "node:fs";
import path from "node:path";
import { MAX_TEMPLATE_BYTES, IPTC_KEYS, TEXT_FIELDS, contentOf, metadataPresetRoots, metadataPresetText, readMetadataPresets, writeEach, type IptcText, type PresetFields, type TextField } from "../library/index.js";
import { checkPresetName } from "../presets/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError } from "./errors.js";
import { written } from "./tools-catalog.js";
import { readMetadata } from "./tools-metadata.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type ApplyMetadataPresetArgs = { uuids: string[]; preset_id?: string | undefined; preset_name?: string | undefined; confirm?: boolean | undefined; dry_run?: boolean | undefined };
export type CreateMetadataPresetArgs = { name: string; fields?: Partial<Record<TextField, string | undefined>> | undefined; from_photo?: string | undefined; copy_fields?: TextField[] | undefined; confirm?: boolean | undefined };
type MetadataPreset = { name: string; id: string };

export async function listMetadataPresets(ctx: ToolContext): Promise<MetadataPreset[]> {
  return (await ctx.deps.client.request("list_metadata_presets", {})).presets;
}

const presetFilesOf = (ctx: ToolContext) => readMetadataPresets(metadataPresetRoots(ctx.deps.client.hello()?.catalog_path));

/** The presets with what each sets, or `unreadable` and why; never a guess. */
export async function withContents(ctx: ToolContext, presets: readonly MetadataPreset[]): Promise<{ presets: Array<MetadataPreset & (PresetFields | { unreadable: string })>; notes: string[] }> {
  const files = await presetFilesOf(ctx);
  return { presets: presets.map((p) => ({ ...p, ...contentOf(files, p) })), notes: files.notes };
}

/** The preset an id or a name means: the exact name first, else the only one that matches case aside. */
function choose(all: readonly MetadataPreset[], args: ApplyMetadataPresetArgs): MetadataPreset {
  const fold = args.preset_name?.toLowerCase();
  const near = all.filter((p) => (args.preset_id !== undefined ? p.id === args.preset_id : p.name.toLowerCase() === fold));
  const found = near.find((p) => p.name === args.preset_name) ?? (near.length === 1 ? near[0] : undefined);
  if (found) return found;
  if (near.length > 1) throw new ToolError("AMBIGUOUS_PRESET", "Several metadata presets have that name: call again with preset_id.", false, { candidates: near });
  throw new ToolError("PRESET_NOT_FOUND", `No metadata preset fits ${JSON.stringify(args.preset_id ?? args.preset_name)}. lr_list_presets with kind "metadata" lists them. A preset made just now with lr_create_metadata_preset shows up only after the user restarts Lightroom; lr_set_iptc writes the same fields without a preset or a restart.`, false);
}

/** What the preset would do to each photo; only reads. */
async function dryRun(ctx: ToolContext, args: ApplyMetadataPresetArgs): Promise<ToolOutput> {
  await ctx.deps.ensureBridge();
  const preset = choose(await listMetadataPresets(ctx), args);
  const content = contentOf(await presetFilesOf(ctx), preset);
  if ("unreadable" in content) throw new ToolError("PRESET_UNREADABLE", `What the metadata preset "${preset.name}" sets is not known: ${content.unreadable} Nothing was written.`, false);
  const { photos, failed } = await readMetadata(ctx, args.uuids);
  const wanted = TEXT_FIELDS.filter((f) => content.fields[f] !== undefined);
  const rows = photos.map((p) => {
    // null: Lightroom did not give the field, as alt_text before 13.2.
    const current = (f: TextField) => (typeof p[f] === "string" ? p[f] : null);
    const differ = wanted.filter((f) => current(f) !== content.fields[f]);
    return {
      uuid: p["uuid"], filename: p["filename"],
      changes: Object.fromEntries(differ.map((f) => [f, { current: current(f), new: content.fields[f] }])),
      unchanged: wanted.filter((f) => !differ.includes(f)),
      ...(p["errors"] !== undefined ? { errors: p["errors"] } : {}),
    };
  });
  const changed = rows.filter((r) => Object.keys(r.changes).length > 0).length;
  // A field that was not compared could change any of the others (Greptile, PR #344).
  const would_change = content.other_fields && changed < rows.length ? null : changed;
  return {
    json: {
      dry_run: true, preset, would_change, photos: rows, failed,
      ...(content.other_fields ? { other_fields: content.other_fields, other_fields_note: "Lightroom's own names: the preset holds these too, for every photo; what the photos have now was not read, so a photo without `changes` may still change, and would_change is null unless every photo is known to." } : {}),
      next: "Nothing was written. Show the user this, and after their yes call again with confirm: true and without dry_run.",
    },
    log: { dry_run: true, would_change, failed: failed.length },
  };
}

/** lr_set_iptc's field names by the plugin's SDK metadata keys; any other key stays as it came. */
const TOOL_NAMES = new Map<string, string>(Object.entries(IPTC_KEYS).map(([tool, sdk]) => [sdk, tool]));

export async function applyMetadataPreset(ctx: ToolContext, args: ApplyMetadataPresetArgs): Promise<ToolOutput> {
  return run(ctx, "lr_apply_metadata_preset", args, async () => {
    if (args.dry_run === true) return dryRun(ctx, args);
    if (args.confirm !== true) throw new ToolError("CONFIRM_REQUIRED", "A metadata preset can overwrite any metadata field: ask the user, then call again with confirm: true.", false);
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_apply_metadata_preset", async () => {
      const preset = choose(await listMetadataPresets(ctx), args);
      let partial = false;
      const out = await writeEach<Record<string, unknown>>(
        args.uuids,
        async (uuid) => {
          const r = await ctx.deps.client.request("apply_metadata_preset", { photo_uuid: uuid, preset_id: preset.id }, { timeoutMs: WRITE_TIMEOUT_MS });
          partial ||= r.partial === true;
          const side = (k: "before" | "after") => Object.fromEntries(r.changes.map((c) => [TOOL_NAMES.get(c.field) ?? c.field, c[k]]));
          return { uuid: r.uuid, filename: r.filename, write_error: r.write_error, after_error: r.after_error, before: side("before"), after: r.after_error === undefined ? side("after") : undefined };
        },
        (r) => (Object.keys(r.after).length > 0 ? null : "Nothing readable changed: the photo already held the preset's values, or Lightroom ignored the preset."),
        "metadata",
        "NOTHING_CHANGED",
      );
      return written(out, {
        preset,
        ...(partial ? { partial: "Lightroom did not give all metadata fields: only lr_set_iptc's fields and keywords were compared." } : {}),
        undo:
          "`before` and `after` list only what changed. Put back with lr_set_iptc (its fields), lr_set_keywords, lr_set_rating, lr_set_color_label " +
          "or lr_set_gps; anything else with Edit > Undo in Lightroom.",
      });
    });
  });
}

/** The fields given, or those copied from the photo; an empty one is left out, since in a preset it would empty the photo's. */
async function wantedFields(ctx: ToolContext, args: CreateMetadataPresetArgs): Promise<{ fields: Partial<IptcText>; left_out: TextField[] }> {
  let from: Record<string, unknown> = args.fields ?? {};
  if (args.from_photo !== undefined) {
    const { photos, failed } = await readMetadata(ctx, [args.from_photo]);
    if (!photos[0]) throw new ToolError(failed[0]?.code ?? "UNKNOWN_PHOTO", failed[0]?.message ?? "The photo could not be read.", false);
    from = photos[0];
  }
  const asked = TEXT_FIELDS.filter((f) => (args.from_photo !== undefined ? args.copy_fields?.includes(f) : args.fields?.[f] !== undefined));
  const unread = args.from_photo !== undefined ? asked.filter((f) => typeof from[f] !== "string") : [];
  if (unread.length > 0) throw new ToolError("FIELD_NOT_READ", `Lightroom did not give the photo's ${unread.join(", ")}, so whether it is empty is not known. Nothing was written: leave it out of copy_fields, or try again.`, true, { fields: unread });
  const fields: Partial<IptcText> = {};
  for (const f of asked) if (typeof from[f] === "string" && from[f].trim() !== "") fields[f] = from[f];
  if (Object.keys(fields).length === 0) throw new ToolError("EMPTY_PRESET", "None of the fields asked for holds any text, so there is nothing to put in a preset.", false);
  return { fields, left_out: asked.filter((f) => fields[f] === undefined) };
}

/** Where Lightroom keeps them: the folder that holds a listed preset, else the open catalog's own preset folder when it has one, else the user's. */
function presetDir(ctx: ToolContext, files: Awaited<ReturnType<typeof readMetadataPresets>>, listed: readonly MetadataPreset[]): string {
  const ids = new Set(listed.map((p) => p.id.toLowerCase()));
  const used = files.files.find((f) => f.id !== undefined && ids.has(f.id.toLowerCase()));
  if (used) return used.dir;
  const roots = metadataPresetRoots(ctx.deps.client.hello()?.catalog_path);
  const dir = (roots.find((r) => r.scope === "catalog" && existsSync(path.dirname(r.dir))) ?? roots.find((r) => r.scope === "user"))?.dir;
  if (dir === undefined) throw new ToolError("PRESET_FOLDER_UNKNOWN", "APPDATA is not set, so Lightroom's metadata preset folder is not known.", false);
  return dir;
}

export async function createMetadataPreset(ctx: ToolContext, args: CreateMetadataPresetArgs): Promise<ToolOutput> {
  return run(ctx, "lr_create_metadata_preset", args, async () => {
    const name = checkPresetName(args.name, "name");
    await ctx.deps.ensureBridge();
    const listed = await listMetadataPresets(ctx);
    const files = await presetFilesOf(ctx);
    const taken = [...listed.map((p) => p.name), ...files.files.flatMap((f) => f.names)].find((n) => n.toLowerCase() === name.toLowerCase());
    if (taken !== undefined) throw new ToolError("PRESET_EXISTS", `A metadata preset is already called "${taken}". Nothing was written: choose another name.`, false);
    const { fields, left_out } = await wantedFields(ctx, args);
    const told = { name, fields, ...(left_out.length > 0 ? { left_out, left_out_note: "Empty, so not in the preset: it leaves these fields alone." } : {}) };
    const { text, id } = metadataPresetText(name, fields);
    if (Buffer.byteLength(text) > MAX_TEMPLATE_BYTES) throw new ToolError("PRESET_TOO_LARGE", `The preset would be larger than ${MAX_TEMPLATE_BYTES / 1024} KB, more than LrC-AVG reads back. Nothing was written: shorten its text.`, false);
    if (args.confirm !== true) return { json: { ...told, written: false, next: "Nothing was written. Show the user the name and every field, and after their yes call again with the same arguments and confirm: true." }, log: { written: false } };
    // Lua's io.open is not known to take other than ASCII here [unverified], and Lightroom takes the name from inside the file.
    const file = `${/^[\x20-\x7e]+$/.test(name) ? name : id}.lrtemplate`;
    const r = await ctx.deps.client.request("create_metadata_preset", { dir: presetDir(ctx, files, listed), file, name, text });
    const seen = r.presets.some((p) => p.id.toLowerCase() === id.toLowerCase());
    return {
      json: { ...told, id, written: true, file: r.path, restart_needed: !seen, next: seen ? "Lightroom lists the preset now: lr_apply_metadata_preset can use it." : "Lightroom does not list the preset yet: tell the user to restart Lightroom. After that lr_apply_metadata_preset can use it." },
      log: { written: true, restart_needed: !seen },
    };
  });
}
