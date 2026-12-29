// lr_edit_in (GitHub issue #398): a photo opened in Photoshop or another editor, and its edited copy back in the catalog.
//   * "Photoshop" with a raw: Lightroom's own Edit in Photoshop (plugin EditIn.lua). What the user saves there comes back as
//     "<name>-Edit.psd", a photo of its own.
//   * A program the user approved on the Plug-in Manager page: the photo as edited is exported as a TIFF, named as Lightroom
//     names them ("<name>-Edit.tif", then "-Edit-2") beside the photo, its color profile is read back, it is added to the
//     catalog above its photo in the stack, and the program is started with the file. It is in the catalog before the user
//     edits it, so what they save needs no import and nothing has to watch the file.
// The program comes from the user's list and nowhere else: `editor` is a name on it, and a path from the chat is refused. It is
// started without a shell, the file as one argument [handle: tests\edit-in.test.ts]. Whether a program opens a file given so is the program's.

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandResult } from "../bridge/index.js";
import { EXPORT_PHOTO_TIMEOUT_MS, IMPORT_PHOTO_TIMEOUT_MS, PlaceError, defaultExportDir, isProfileOf, pictureFacts, placeExport, type ColorSpace, type PictureFacts } from "../library/index.js";
import { isInside } from "../preview/index.js";
import { ToolError, toToolError } from "./errors.js";
import { answered } from "./tools-collections.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

const TOOL = "lr_edit_in";
export const PHOTOSHOP = "Photoshop";
export const EDITORS_HOW = "In Lightroom: File > Plug-in Manager > LrC-AVG, \"Photo editors the AI may open\", Add a program (only the user can)";
/** Selecting a photo in Develop, its folder opened when it must be (DevelopSession.lua SELECT_CAP), and the call after it. */
const OPEN_TIMEOUT_MS = 90_000;

export type EditInArgs = { uuid: string; editor?: string | undefined; color_space?: ColorSpace | undefined; bit_depth?: 8 | 16 | undefined };
type Info = CommandResult<"edit_in_info">;
type Editor = Info["editors"][number];
/** Starts `exe` with `file`; resolves once it runs, rejects when it cannot be started. */
export type StartProgram = (exe: string, file: string) => Promise<void>;

export const startProgram: StartProgram = (exe, file) =>
  new Promise((resolve, reject) => {
    // No shell: the path is one argument, whatever characters it has. Detached: the editor outlives the engine.
    const child = spawn(exe, [file], { detached: true, stdio: "ignore", shell: false });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const usable = (e: Editor): boolean => e.exists && path.win32.isAbsolute(e.path) && /\.exe$/i.test(e.path);

/** What the user can choose from: Lightroom's own Photoshop command for a raw, and the approved programs. */
function choices(info: Info) {
  const raw = isRaw(info);
  const listed = info.editors.map((e) => ({ name: e.name, path: e.path, sends: "a new TIFF", ...(usable(e) ? {} : { problem: "the program is not there" }) }));
  const own = info.editors.some((e) => same(e.name, PHOTOSHOP)) ? [] : [{ name: PHOTOSHOP, sends: "the raw, through Lightroom's own Edit in Photoshop", ...(raw ? {} : { problem: "for raw photos only" }) }];
  return { editors: [...own, ...listed], ...(info.invalid.length > 0 ? { not_used: info.invalid } : {}), add_an_editor: EDITORS_HOW };
}
const isRaw = (info: Info): boolean => info.photo.file_format === "RAW" || info.photo.file_format === "DNG";

/** Lightroom's own command; the photo has to be the one open in Develop. */
async function inPhotoshop(ctx: ToolContext, args: EditInArgs, info: Info): Promise<Record<string, unknown>> {
  const { client } = ctx.deps;
  if (!isRaw(info)) {
    throw new ToolError("NOT_RAW", `${info.photo.filename} is not a raw: Lightroom would ask in a dialog what to send, and nothing works while that is open. Nothing was opened. With Photoshop.exe on the user's list it gets a TIFF instead. ${EDITORS_HOW}.`, false);
  }
  if (args.color_space !== undefined || args.bit_depth !== undefined) {
    throw new ToolError("BAD_ARGUMENTS", `color_space and bit_depth are for the approved programs. Lightroom's own Edit in Photoshop uses the user's settings in Preferences > External Editing. Leave them out, or the user adds Photoshop.exe to the list. ${EDITORS_HOW}.`, false);
  }
  await client.request("select_photo", { uuid: args.uuid, in_develop: true }, { timeoutMs: OPEN_TIMEOUT_MS });
  await answered(client.request("edit_in_photoshop", { photo_uuid: args.uuid }, { timeoutMs: OPEN_TIMEOUT_MS }), "Photoshop may open the photo all the same: ask the user before you try again.");
  const stem = path.win32.parse(info.photo.path).name;
  return {
    status: "sent",
    editor: PHOTOSHOP,
    source: info.photo.filename,
    next: `Lightroom was told to open the photo in Photoshop; whether it did, only the user sees. Once they saved it there, the copy is a photo of its own beside the raw: lr_search_photos with filename "${stem}-Edit" finds it.`,
  };
}

/** The photo as edited, as a TIFF in the plugin's folder, under its "-Edit" name; its profile must be the one asked for. */
async function tiff(ctx: ToolContext, uuid: string, stem: string, space: ColorSpace, bits: 8 | 16): Promise<{ dir: string; file: string; facts: PictureFacts }> {
  const r = await ctx.deps.client.request(
    "export_photo",
    // The position stays: this is the user's own copy, not one to send out (issue #398, "keeps its GPS position").
    { photo_uuid: uuid, format: "tiff", bit_depth: bits, remove_location: false, settings: { LR_export_colorSpace: space, LR_tiff_compressionMethod: "compressionMethod_None" } },
    { timeoutMs: EXPORT_PHOTO_TIMEOUT_MS },
  );
  const [made] = r.files;
  const root = ctx.deps.exportDir ?? defaultExportDir();
  if (made === undefined || r.files.length !== 1 || !isInside(root, r.dir) || !isInside(r.dir, made)) throw new ToolError("EXPORT_FAILED", "Lightroom did not write one TIFF where it should. Nothing was opened.", false);
  const facts = await pictureFacts(made);
  if (!isProfileOf(space, facts.profile) || (facts.bits !== null && facts.bits !== bits)) {
    throw new ToolError("WRONG_FILE", `Lightroom's TIFF has the color profile "${facts.profile || "none"}" and ${facts.bits ?? "unknown"} bits, not ${space} and ${bits} bits. It was not kept, and nothing was opened.`, false);
  }
  const file = path.join(r.dir, `${stem}-Edit.tif`);
  if (file !== made) await fs.rename(made, file);
  return { dir: r.dir, file, facts };
}

/** The TIFF beside the photo; a name that is taken is never overwritten ("-Edit-2"). */
async function beside(ctx: ToolContext, made: { dir: string; file: string }, folder: string): Promise<string> {
  try {
    const [placed] = await placeExport(ctx.deps.exportDir ?? defaultExportDir(), made.dir, [made.file], folder, "rename");
    return (placed as { file: string }).file;
  } catch (err) {
    const kept = err instanceof PlaceError ? "" : ` It is kept in ${made.dir} until the engine next starts.`;
    throw new ToolError("MOVE_FAILED", `The TIFF could not be put beside the photo, in ${folder}: ${(err as Error).message}.${kept} Nothing was opened.`, false);
  }
}

async function inEditor(ctx: ToolContext, args: EditInArgs, info: Info, editor: Editor, start: StartProgram): Promise<Record<string, unknown>> {
  if (!usable(editor)) throw new ToolError("EDITOR_MISSING", `${editor.name} is on the user's list, but no program is at ${editor.path}. Nothing was opened. ${EDITORS_HOW}.`, false);
  const [space, bits] = [args.color_space ?? "ProPhotoRGB", args.bit_depth ?? 16];
  const made = await tiff(ctx, args.uuid, path.parse(info.photo.path).name, space, bits);
  const file = await beside(ctx, made, path.dirname(info.photo.path));
  const { width, height, profile } = made.facts;
  const json: Record<string, unknown> = { editor: editor.name, program: editor.path, source: info.photo.filename, ...(info.photo.copy_name !== undefined ? { copy_name: info.photo.copy_name } : {}), file, width, height, bit_depth: bits, color_profile: profile };
  let added: CommandResult<"import_photo">;
  try {
    added = await ctx.deps.client.request("import_photo", { path: file, stack_with: args.uuid, stack_position: "above" }, { timeoutMs: IMPORT_PHOTO_TIMEOUT_MS });
  } catch (err) {
    const e = toToolError(err);
    throw new ToolError(e.code, `The TIFF is at ${file}, but Lightroom did not say that it is in the catalog, so it was not opened: ${e.message} Do not call again for the same photo: lr_import_photos adds the file, and the user can open it themselves.`, false, json);
  }
  Object.assign(json, { uuid: added.uuid, stack: added.stack ? { position: added.stack.position, count: added.stack.count } : null });
  try {
    await start(editor.path, file);
  } catch (err) {
    return { status: "not_opened", ...json, reason: `${editor.name} did not start: ${(err as Error).message}`, next: "The TIFF is made and in the catalog. Do not call again, which would make a second one: ask the user to open the file in the program themselves." };
  }
  return { status: "sent", ...json, next: `${editor.name} was started with the TIFF. The user edits it there and saves it under the same name; it is in the catalog already, stacked with its photo. Until they saved, it is only the photo as edited in Lightroom. lr_get_preview with this uuid shows it afterwards. A new call makes a new TIFF without their work.` };
}

export function editIn(ctx: ToolContext, args: EditInArgs, start: StartProgram = startProgram): Promise<ToolOutput> {
  return run(ctx, TOOL, args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    const info = await ctx.deps.client.request("edit_in_info", { photo_uuid: args.uuid });
    const { editor: asked } = args;
    if (asked === undefined) return { json: { status: "choose", source: info.photo.filename, ...choices(info), next: "Nothing was opened. Ask the user which editor, then call again with its name as editor." }, log: { editors: info.editors.length } };
    const editor = info.editors.find((e) => same(e.name, asked));
    if (!editor && !same(asked, PHOTOSHOP)) {
      throw new ToolError("EDITOR_NOT_APPROVED", `"${asked}" is not the name of a program on the user's list, and a path cannot be given here. Nothing was opened. ${EDITORS_HOW}.`, false, choices(info));
    }
    const json = await sessions.whenIdle(TOOL, () => (editor ? inEditor(ctx, args, info, editor, start) : inPhotoshop(ctx, args, info)));
    return { json: { ...json }, log: { status: json["status"], editor: json["editor"], file: json["file"] ?? null } };
  });
}
