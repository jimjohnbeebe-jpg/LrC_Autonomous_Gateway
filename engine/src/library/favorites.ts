// The names in a client's list of favorites, and the photos the export records name for them (GitHub issue #367,
// lr_client_favorites; mcp\tools-favorites.ts matches the rest by file name). A list is a pasted message, one name a line
// or separated by commas, or the CSV text of an online gallery. Nothing in it is read as anything but file names.

import path from "node:path";
import { nameKey, stripPhotoExtension } from "./by-name.js";
import type { ExportRecord } from "./export-record.js";

/** Names in one list [inference: the figure, the photos one collection_photos command takes]. */
export const MAX_FAVORITES = 500;
/** Characters in one list [inference: the figure]. */
export const MAX_LIST_LENGTH = 200_000;
/** The longest file name Windows allows; a longer cell is a sentence. */
const MAX_NAME = 255;

/** The rows and cells of delimited text, a cell in double quotes kept whole ("" is a quote in it). */
export function cellsOf(text: string): string[][] {
  // The separator the first line holds most of: a message has none, or commas.
  const first = text.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  const separator = [",", ";", "\t"].map((s) => [s, first.split(s).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    rows.at(-1)?.push(cell.trim());
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') [cell, i] = [`${cell}"`, i + 1];
      else quoted = false;
    } else if (c === '"' && cell.trim() === "") [cell, quoted] = ["", true];
    else if (c === separator) endCell();
    else if (c === "\n") {
      endCell();
      rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  endCell();
  return rows.filter((r) => r.some((x) => x !== ""));
}

const HEADER = /^(file|image|photo|picture)?[ _-]?(file)?names?$|^(files?|images?|photos?|pictures?)$/i;
/** One word with a digit in it, such as IMG_2: a file name whose extension was left out, not a line of the message. */
const NUMBERED = /^[\w()-]*\d[\w()-]*$/;
const isPhotoName = (s: string): boolean => stripPhotoExtension(s) !== s;
/** Without a bullet, a number before it ("3. IMG_1.jpg") and the folders of a path. */
const bare = (s: string): string => (s.replace(/^\s*(?:[-*•]|\d{1,4}[.)])\s+/, "").split(/[\\/]/).at(-1) ?? "").trim();

/** The column under a heading such as "Filename" ("Name" may be the client's own), or -1: the one with the most photo files, "file" in its heading first. */
function nameColumn(rows: readonly string[][]): number {
  const [head = [], ...body] = rows;
  const files = (i: number) => body.filter((r) => isPhotoName(r[i] ?? "")).length;
  const best = head
    .flatMap((h, i) => (HEADER.test(h) ? [{ i, score: files(i) + (/file/i.test(h) ? 0.5 : 0) }] : []))
    .reduce((a, b) => (b.score > a.score ? b : a), { i: -1, score: -1 });
  return best.score < 1 && body.flat().some(isPhotoName) ? -1 : best.i;
}

/** `name` is the cell; `words`: the file names inside it, tried when nothing has the whole cell's name ("I love IMG_1.jpg!"). */
export type ListedName = { name: string; words: string[] };

/**
 * The names of a list, each once, in its order. A column headed "Filename" or the like is the only one read; without one,
 * the cells that name a photo file or look like one without its extension (IMG_2); and where none names a file, every cell, for galleries that leave the extension out.
 */
export function listedNames(text: string): { names: ListedName[]; passed_over: number } {
  const rows = cellsOf(text);
  const column = nameColumn(rows);
  const cells = (column >= 0 ? rows.slice(1).map((r) => r[column] ?? "") : rows.flat()).filter((c) => c !== "");
  const wordsOf = (s: string) => s.split(/[\s,;]+/).map((w) => bare(w.replace(/^[("'<[]+|[)"'>\],;:!?.]+$/g, ""))).filter(isPhotoName);
  const read = cells.map((c) => ({ name: bare(c), words: wordsOf(c) }));
  const withFile = read.filter((r) => isPhotoName(r.name) || r.words.length > 0);
  const used = (column >= 0 || withFile.length === 0 ? read : read.filter((r) => withFile.includes(r) || NUMBERED.test(r.name))).filter((r) => r.name !== "" && (r.name.length <= MAX_NAME || r.words.length > 0));
  const names = new Map(used.map((r) => [nameKey(r.name), r]));
  return { names: [...names.values()], passed_over: cells.length - used.length };
}

/** A photo an export record names for a file. */
export type Recorded = { uuid: string; filename: string | null; file: string; exported: string };

/**
 * The files of the records as photos, by name with and without the extension (a gallery may turn a TIFF into a JPEG). For
 * each path only the newest export counts, as it may have overwritten the file, and only when it was made from `catalog`: a
 * uuid means nothing in another one, and a file another catalog wrote last holds none of this one's photos (Greptile, PR #445). A skipped file was there before, so its record says nothing about it. `folder`: only exports there.
 */
export function recordedFiles(records: readonly ExportRecord[], catalog: string, folder?: string): (name: string) => Recorded[] {
  const key = (p: string) => path.normalize(p).toLowerCase();
  const byPath = new Map<string, Recorded | null>();
  const there = records.filter((r) => folder === undefined || key(r.folder) === key(folder));
  for (const r of there.sort((a, b) => a.created.localeCompare(b.created) || a.part - b.part)) {
    const ours = r.catalog !== null && key(r.catalog) === key(catalog);
    for (const p of r.photos) {
      for (const f of p.files) if (f.status !== "skipped" && isPhotoName(f.path)) byPath.set(key(f.path), ours ? { uuid: p.uuid, filename: p.filename, file: f.path, exported: r.created } : null);
    }
  }
  const [full, stem] = [new Map<string, Recorded[]>(), new Map<string, Recorded[]>()];
  const put = (map: Map<string, Recorded[]>, name: string, r: Recorded) => map.set(name, [...(map.get(name) ?? []).filter((x) => x.uuid !== r.uuid), r]);
  for (const r of byPath.values()) {
    if (r === null) continue;
    const name = path.basename(r.file);
    put(full, nameKey(name), r);
    put(stem, nameKey(stripPhotoExtension(name)), r);
  }
  return (name) => full.get(nameKey(name)) ?? stem.get(nameKey(stripPhotoExtension(name))) ?? [];
}
