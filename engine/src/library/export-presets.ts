// lr_list_export_presets (GitHub issue #309): the export preset files on this PC. The SDK lists none [upstream claim:
// Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/ExportPresets.lua:9-12], so they are read from disk, here in
// the engine: each folder under "Export Presets", in Lightroom's own folder and, when presets are stored with the catalog,
// in "Lightroom Settings" beside it [upstream claim: the same file, presetRoots]. Read only, and bounded: links are not
// followed, and the depth, the folders, the files and each file's size have limits.

import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { clip, exportPresetArgs, type Verdict } from "./export-preset-args.js";
import { TemplateError, parseTemplate, type LuaTable } from "./lrtemplate.js";

/** Lightroom's own files are about 2-3 KB [inference: the figures below, far above that]. */
export const MAX_TEMPLATE_BYTES = 256 * 1024;
export const MAX_TEMPLATES = 300;
const MAX_FOLDERS = 200;
const MAX_FOLDER_DEPTH = 4;

type Scope = "user" | "catalog";
export type PresetRoot = { scope: Scope; dir: string };
export type ExportPreset = { name: string; folder: string; scope: Scope; file: string } & Verdict;
export type ExportPresets = { presets: ExportPreset[]; folders: string[]; notes: string[] };
type Found = PresetRoot & { folder: string; file: string };

/** Lightroom's folder of one kind of preset and, with the open catalog's path, the one beside that catalog. */
export function presetRoots(kind: "Export Presets" | "Metadata Presets", catalog: string | undefined, env: NodeJS.ProcessEnv = process.env): PresetRoot[] {
  const appData = env["APPDATA"];
  return [
    ...(appData ? [{ scope: "user" as const, dir: path.join(appData, "Adobe", "Lightroom", kind) }] : []),
    ...(catalog ? [{ scope: "catalog" as const, dir: path.join(path.dirname(catalog), "Lightroom Settings", kind) }] : []),
  ];
}
export const exportPresetRoots = (catalog: string | undefined, env?: NodeJS.ProcessEnv): PresetRoot[] => presetRoots("Export Presets", catalog, env);

const byName = (a: Dirent, b: Dirent): number => (a.name < b.name ? -1 : 1);

/** The preset files under one root, a folder's own before its subfolders'; what was not looked at goes to `notes`. */
export async function presetFiles(root: PresetRoot, notes: string[]): Promise<Found[]> {
  const found: Found[] = [];
  const queue: Array<{ folder: string; depth: number }> = [{ folder: "", depth: 0 }];
  for (let i = 0; i < queue.length; i++) {
    const { folder, depth } = queue[i] as { folder: string; depth: number };
    const where = `${root.scope} preset folder${folder ? ` "${clip(folder)}"` : ""}`;
    let entries: Dirent[];
    try {
      entries = await fs.readdir(path.join(root.dir, folder), { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (folder !== "" || code !== "ENOENT") notes.push(`The ${where} could not be read (${code ?? "error"}).`);
      continue;
    }
    for (const e of entries.sort(byName)) {
      const inside = path.join(folder, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_FOLDER_DEPTH && queue.length < MAX_FOLDERS) queue.push({ folder: inside, depth: depth + 1 });
        else notes.push(`The ${root.scope} preset folder "${clip(inside)}" was not looked at (at most ${MAX_FOLDERS} folders, ${MAX_FOLDER_DEPTH} levels deep).`);
      } else if (path.extname(e.name).toLowerCase() === ".lrtemplate" || e.isSymbolicLink()) {
        if (e.isFile()) found.push({ ...root, folder, file: e.name });
        else notes.push(`"${clip(inside)}" in the ${root.scope} presets is a link and was not followed.`);
      }
    }
  }
  return found;
}

/** The file's bytes, at most MAX_TEMPLATE_BYTES of them; throws TemplateError above that. */
async function readBounded(file: string): Promise<Buffer> {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    if (size > MAX_TEMPLATE_BYTES) throw new TemplateError(`the file is larger than ${MAX_TEMPLATE_BYTES / 1024} KB`);
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** A preset file parsed, or why it could not be. */
export async function readTemplate(file: string): Promise<{ template: LuaTable } | { reason: string }> {
  try {
    return { template: parseTemplate(await readBounded(file)) };
  } catch (err) {
    const why = err instanceof TemplateError ? err.message : `it could not be opened (${(err as NodeJS.ErrnoException).code ?? "error"})`;
    return { reason: `The file could not be read as a preset: ${why}.` };
  }
}

async function load(f: Found): Promise<ExportPreset> {
  const row = { name: clip(path.basename(f.file, path.extname(f.file))), folder: f.folder, scope: f.scope, file: f.file };
  const t = await readTemplate(path.join(f.dir, f.folder, f.file));
  if ("reason" in t) return { ...row, usable: false, reason: t.reason };
  const title = t.template.get("title");
  const name = typeof title === "string" ? clip(title) : "";
  return { ...row, ...(name !== "" ? { name } : {}), ...exportPresetArgs(t.template) };
}

/** Every export preset under `roots`, or those of one folder (its name, case aside). */
export async function listExportPresets(roots: readonly PresetRoot[], only?: string): Promise<ExportPresets> {
  const notes: string[] = [];
  const all: Found[] = [];
  for (const root of roots) all.push(...(await presetFiles(root, notes)));
  const key = (folder: string): string => folder.replaceAll("/", "\\").toLowerCase();
  const files = only === undefined ? all : all.filter((f) => key(f.folder) === key(only));
  if (files.length > MAX_TEMPLATES) notes.push(`Only the first ${MAX_TEMPLATES} of ${files.length} preset files were read: give a folder.`);
  const presets: ExportPreset[] = [];
  for (const f of files.slice(0, MAX_TEMPLATES)) presets.push(await load(f));
  return { presets, folders: [...new Set(all.map((f) => f.folder))], notes: notes.slice(0, 20) };
}
