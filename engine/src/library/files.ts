// The file side of lr_export_photos and lr_import_photos (GitHub issue #55, engine 0.17.0): what the
// engine does on disk, so that neither depends on Lightroom's own collision or copy handling.
//
// Export: the plugin exports one photo into a new folder of its own under <temp>\LrC-AVG\exports
// (plugin\LrC-AVG.lrplugin\Transfer.lua exportPhoto); placeExport() moves those files into the user's
// folder, a name already there renamed ("name-2.jpg"), overwritten or skipped as asked, a raw and its
// sidecars as one (issue #411: "original" wrote a NEF and its .xmp [handle:
// docs\reports\phase6\automaat-files-check\check.txt "original:"]), and removes the plugin's folder, or keeps it when placing fails (issue #76); purgeExports() empties the
// exports folder at engine start and exit. It moves only files inside the exports folder, as the preview service reads
// only inside its own (preview\service.ts isInside); the two temp folders are the same
// (preview\service.ts header, Phase 1 handle).
// Import: importFiles() lists the photo files under a folder; import-copy.ts copies them for `copy_to`.
//
// Both tools stop starting photos after CALL_BUDGET_MS and say which are left, because Claude
// Desktop's tool call has a time limit, not measured (issue #136). A 168.5 s call's result most likely
// reached the model, and Desktop has never sent a cancel [inference, handle:
// docs\reports\phase8.5\desktop-call-limit.md row 5 and Observed]. The longest work these limits allow
// is the bridge wait (mcp\bridge-gate.ts, 15 s) plus the budget plus one slow photo: 165 s for an
// export and 135 s for an import (the earlier 160/130 s figure left the bridge wait out). Since issue
// #155 (R3) the call itself answers `pending` at the call deadline (mcp\deadline.ts, 50 s) and the
// work's result goes to the next identical call.

import { randomUUID } from "node:crypto";
import { constants, readdirSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isInside } from "../preview/index.js";

/** Photos per lr_add_to_collection call (plugin Transfer.lua MAX_UUIDS). */
export const MAX_COLLECTION_PHOTOS = 500;
/** Photos per lr_export_photos call; the time budget usually ends a call sooner. */
export const MAX_EXPORT_PHOTOS = 500;
/**
 * When a call stops starting photos [inference: the figure, 30 s under the MCP SDK's default request
 * timeout, handle: node_modules\@modelcontextprotocol\server\dist\src-DdvbAHrR.mjs:6070
 * DEFAULT_REQUEST_TIMEOUT_MSEC = 6e4, SDK 2.4.0; issue #155 R3 took it from 40 s so that the bridge wait, the
 * budget and a photo of normal length end before the 50 s call deadline, mcp\deadline.ts].
 */
export const CALL_BUDGET_MS = 30_000;
/** One photo's export, full size included [inference: the figure; a 1600 px preview takes ~2.6 s, docs\reports\phase0\S1.md]. */
export const EXPORT_PHOTO_TIMEOUT_MS = 120_000;
/** One file's import: the write gate waits up to 60 s (plugin Gate.lua WAIT_SECONDS), then addPhoto. */
export const IMPORT_PHOTO_TIMEOUT_MS = 90_000;

/** The raw types of PHOTO_EXTENSIONS, DNG aside: those whose JPEG of the same name is a sidecar (raw-jpeg.ts). */
export const RAW_EXTENSIONS: readonly string[] = [
  ".nef", ".nrw", ".cr2", ".cr3", ".crw", ".arw", ".srf", ".sr2", ".raf", ".orf", ".ori", ".rw2", ".rwl", ".pef", ".ptx", ".srw", ".x3f",
  ".3fr", ".fff", ".ari", ".bay", ".cap", ".iiq", ".eip", ".dcr", ".dcs", ".drf", ".k25", ".kdc", ".erf", ".gpr", ".mdc", ".mef", ".mos", ".mrw", ".pxn", ".raw",
];

/**
 * File types offered to Lightroom's addPhoto [inference: Automaat's list, vendor\automaat\plugin\
 * LightroomMCP.lrplugin\HandlerImport.lua:36-41, plus the raw formats of current Canon, Fujifilm,
 * Olympus/OM, Panasonic, Pentax, Samsung and Nikon cameras and HEIC]. A file Lightroom refuses is
 * listed in `failed`, the others still imported. Issue #218 row 11 added the rest of upstream's list (Automaat PR
 * #294) [upstream claim: Automaat/lightroom-mcp@1040453 plugin/LightroomMCP.lrplugin/HandlerImport.lua:10-17];
 * which of them Lightroom imports is [unverified] (engine\tests\catalog-files.test.ts keeps the lists aligned).
 */
export const PHOTO_EXTENSIONS = new Set([
  ...RAW_EXTENSIONS,
  ".jpg", ".jpeg", ".jpe", ".png", ".tif", ".tiff", ".dng", ".heic", ".heif", ".hif", ".avif", ".jxl", ".psd", ".psb",
]);

/**
 * What Lightroom keeps beside a raw under the raw's name (issue #411): its settings (.xmp) and its masks and AI edits (.acr)
 * [handle: fixtures\20260906-_OZ80005.NEF with .acr and .xmp beside it, listed 2026-12-27; what the .acr holds: the page issue #411 names].
 */
export const isSidecar = (file: string): boolean => /\.(xmp|acr)$/i.test(file);
export const isJpeg = (file: string): boolean => /\.jp(e|g|eg)$/i.test(file);
/** What a photo and its sidecars share: folder and name without the extension, case aside. */
export const stemOf = (file: string): string => file.slice(0, file.length - path.extname(file).length).toLowerCase();

/** The plugin's export folder: <temp>\LrC-AVG\exports. */
export function defaultExportDir(): string {
  return path.join(os.tmpdir(), "LrC-AVG", "exports");
}

/** A leading "~" is the user's home folder; the result is resolved. */
export function expandHome(p: string): string {
  const t = p.trim();
  return path.resolve(t === "~" || t.startsWith("~/") || t.startsWith("~\\") ? path.join(os.homedir(), t.slice(1)) : t);
}

/** True for an absolute path, "~" counting as absolute. */
export function isAbsoluteFolder(p: string): boolean {
  const t = p.trim();
  return t === "~" || t.startsWith("~/") || t.startsWith("~\\") || path.isAbsolute(t);
}

export type OnExisting = "rename" | "overwrite" | "skip";
export type Placed = { file: string; status: "written" | "renamed" | "overwritten" | "skipped" };
export const exists = (p: string): Promise<boolean> => fs.access(p).then(() => true, () => false);

/** Move, across drives too (rename gives EXDEV there). */
async function move(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    await fs.copyFile(from, to);
    await fs.rm(from, { force: true });
  }
}

/** A placement that failed part-way; `placed`: the files that are in the user's folder already, which now hold the new photo. */
export class PlaceError extends Error {
  readonly placed: Placed[];

  constructor(message: string, placed: Placed[]) {
    super(message);
    this.name = "PlaceError";
    this.placed = placed;
  }
}

/** A file and the path it goes to. */
type Move = readonly [from: string, to: string];

/**
 * Replace the files at each `to` with `from`, keeping them as they were if a new one cannot be brought there (CodeRabbit,
 * PR #73): the new files are first all moved beside them under temporary names, then renamed over them, each in one step.
 * fs.rename replaces an existing file on Windows [handle: Claude Code, 2026-10-04, Node v24.11.1:
 * renameSync("rn-a.txt", "rn-b.txt") over an existing rn-b.txt left rn-b.txt holding rn-a.txt's text].
 */
async function replace(moves: readonly Move[]): Promise<void> {
  const staged: Array<{ from: string; to: string; temp: string }> = [];
  const replaced: string[] = [];
  try {
    for (const [from, to] of moves) {
      const temp = `${to}.avg-${randomUUID().slice(0, 8)}.tmp`;
      await move(from, temp);
      staged.push({ from, to, temp });
    }
    // ponytail: a step for each file, not one for the group: when a later one is held open, the error names those already
    // replaced. Backups of the old files would undo that.
    for (let next = staged[0]; next; next = staged[0]) {
      await fs.rename(next.temp, next.to);
      staged.shift();
      replaced.push(next.to);
    }
  } catch (err) {
    // Back into the plugin's folder, which a failed placement keeps (issue #76). If that fails too, the
    // staged file is the only whole copy: it is kept and named (Greptile, PR #137).
    const stuck: string[] = [];
    for (const { from, temp } of staged) await move(temp, from).catch(() => stuck.push(temp));
    if (stuck.length === 0 && replaced.length === 0) throw err;
    const already = replaced.length > 0 ? `; already replaced: ${replaced.join(", ")}` : "";
    throw new PlaceError(`${(err as Error).message}${already}${stuck.length > 0 ? `; the export is kept at ${stuck.join(", ")}` : ""}`, replaced.map((file) => ({ file, status: "overwritten" })));
  }
}

/**
 * Copy every `from` to its `to` only if nothing is at any of them, then remove the sources; false, leaving nothing
 * copied, when something is. COPYFILE_EXCL makes the check and the create one step, so a file another program
 * makes in between is never replaced (issue #76), as fs.rename would replace it on Windows (replace()).
 * Once the copies landed the files are placed: a source that cannot be removed (EBUSY, EPERM) is left to
 * placeExport's removal of the plugin's folder and the purge at the next engine start [inference], as
 * failing here would report a placed file as MOVE_FAILED and a retry would place it twice (review, 2026-10-11).
 */
async function placeNew(moves: readonly Move[]): Promise<boolean> {
  for (const [, to] of moves) if (await exists(to)) return false; // before a large raw is copied for nothing
  const made: string[] = [];
  for (const [from, to] of moves) {
    try {
      await fs.copyFile(from, to, constants.COPYFILE_EXCL);
      made.push(to);
    } catch (err) {
      for (const copy of made) await fs.rm(copy, { force: true });
      // A folder of that name gives EPERM, not EEXIST [handle: Claude Code, 2026-10-11, Node v24.11.1:
      // copyFileSync(a, <existing folder>, COPYFILE_EXCL) threw EPERM, onto an existing file EEXIST].
      if ((err as NodeJS.ErrnoException).code === "EEXIST" || (await exists(to))) return false;
      throw err;
    }
  }
  for (const [from] of moves) await fs.rm(from, { force: true }).catch(() => undefined);
  return true;
}

/**
 * The files of one export as groups that keep one name (issue #411): a photo first, then its sidecars. A RAW+JPEG pair is not a
 * group: the sidecars go with the file that is not the JPEG. A sidecar without its photo is a group of its own.
 */
function groupsOf(files: readonly string[]): string[][] {
  const photos = files.filter((f) => !isSidecar(f));
  const groups = new Map(photos.map((f) => [f, [f]]));
  for (const f of files.filter(isSidecar)) {
    const same = photos.filter((p) => stemOf(p) === stemOf(f));
    const owner = same.find((p) => !isJpeg(p)) ?? same[0];
    if (owner === undefined) groups.set(f, [f]);
    else groups.get(owner)?.push(f);
  }
  return [...groups.values()];
}

/**
 * Place one group in `folder` under its own name, or, when a name of it is taken, as `onExisting` says: all of it replaced or
 * skipped, or all of it under the first number n (from 2) for which every "name-n.ext" is free. `written` (lower case) are
 * the paths this export run has written: overwrite and skip are not for those, so such a group is renamed.
 */
async function placeGroup(group: readonly string[], folder: string, onExisting: OnExisting, written: ReadonlySet<string>): Promise<Placed[]> {
  const under = (suffix: string): Move[] =>
    group.map((from) => {
      const ext = path.extname(from);
      return [from, path.join(folder, path.basename(from, ext) + suffix + ext)];
    });
  const all = (moves: readonly Move[], status: Placed["status"]): Placed[] => moves.map(([, file]) => ({ file, status }));
  const own = under("");
  if (await placeNew(own)) return all(own, "written");
  if (onExisting !== "rename" && !own.some(([, to]) => written.has(to.toLowerCase()))) {
    if (onExisting === "skip") return all(own, "skipped");
    const there = await Promise.all(own.map(([, to]) => exists(to)));
    await replace(own);
    return own.map(([, file], i) => ({ file, status: there[i] ? "overwritten" : "written" }));
  }
  for (let n = 2; ; n++) {
    const numbered = under(`-${n}`);
    if (await placeNew(numbered)) return all(numbered, "renamed");
  }
}

/** Plugin export folders a failed placement kept, by their first level below the exports folder (lower case). */
const kept = new Set<string>();
const topLevel = (exportDir: string, p: string): string => (path.relative(path.resolve(exportDir), path.resolve(p)).split(path.sep)[0] ?? "").toLowerCase();

/**
 * Move the plugin's exported files into `folder` (made if missing), then remove the plugin's folder
 * `dir`. Throws, moving nothing, when `dir` or a file is not inside `exportDir`. When placing fails,
 * `dir` is kept with whatever is left in it (issue #76, decided by Jim: "keep temp"), and
 * purgeExports() leaves it alone for the rest of this engine's run.
 */
export async function placeExport(exportDir: string, dir: string, files: readonly string[], folder: string, onExisting: OnExisting, written: Set<string> = new Set()): Promise<Placed[]> {
  if (!isInside(exportDir, dir) || files.some((f) => !isInside(dir, f))) {
    throw new Error(`the plugin's export is not inside ${exportDir}: ${dir}`);
  }
  const placed: Placed[] = [];
  try {
    await fs.mkdir(folder, { recursive: true });
    for (const group of groupsOf(files)) {
      for (const p of await placeGroup(group, folder, onExisting, written)) {
        if (p.status !== "skipped") written.add(p.file.toLowerCase());
        placed.push(p);
      }
    }
  } catch (err) {
    kept.add(topLevel(exportDir, dir));
    const all = [...placed, ...(err instanceof PlaceError ? err.placed : [])];
    if (all.length > 0) throw new PlaceError((err as Error).message, all);
    throw err;
  }
  // Everything is placed: a folder that cannot be removed now goes at the next purge (placeNew).
  await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  return placed;
}

/**
 * Delete what is in the exports folder, but the folders kept by a failed placement during this run:
 * at engine start and exit, as the previews folder is (PRD NFR-6, preview\service.ts purge). Never throws.
 */
export function purgeExports(exportDir: string = defaultExportDir()): void {
  let names: string[];
  try {
    names = readdirSync(exportDir);
  } catch {
    return; // no folder yet
  }
  for (const name of names) {
    if (kept.has(name.toLowerCase())) continue;
    try {
      rmSync(path.join(exportDir, name), { recursive: true, force: true });
    } catch {
      // A file Lightroom still holds open, the next purge takes it [inference].
    }
  }
}

/** The photo files at `source`: the file itself, or those under the folder (below it too when `recursive`), sorted. */
export async function importFiles(source: string, recursive: boolean): Promise<string[]> {
  const stat = await fs.stat(source);
  if (stat.isFile()) return [source];
  const names = await fs.readdir(source, { recursive });
  const files: string[] = [];
  for (const name of names) {
    if (!PHOTO_EXTENSIONS.has(path.extname(name).toLowerCase())) continue;
    const file = path.join(source, name);
    const s = await fs.stat(file).catch(() => null);
    if (s?.isFile()) files.push(file);
  }
  return files.sort();
}
