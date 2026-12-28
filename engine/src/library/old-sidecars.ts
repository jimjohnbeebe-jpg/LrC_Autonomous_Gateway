// The sidecars an overwriting export did not replace (GitHub issue #423): "original" put a new raw in the folder, and an
// older .acr or .xmp of its name, which this export did not write, would attach to it. The .acr is renamed to
// "<name>.acr.old" and named in the answer, nothing is deleted [stated: Jim, 2026-12-28, issue #423]; an .xmp is left and
// named, as that decision is about the .acr. Not touched: a file this run wrote, and one that may belong to another raw of the same name.

import fs from "node:fs/promises";
import path from "node:path";
import { RAW_EXTENSIONS, exists, isSidecar, stemOf, type Placed } from "./files.js";

/** `renamed_to`, or why the file is still where it was. */
export type OldSidecar = { file: string; renamed_to: string } | { file: string; left: string };

const isRaw = (file: string): boolean => [...RAW_EXTENSIONS, ".dng"].includes(path.extname(file).toLowerCase());
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** "<file>.old", or the first of ".old2", ".old3", ... that is free. */
async function freeName(file: string): Promise<string> {
  let to = `${file}.old`;
  for (let n = 2; await exists(to); n++) to = `${file}.old${n}`;
  return to;
}

async function setAside(file: string): Promise<OldSidecar> {
  if (!/\.acr$/i.test(file)) return { file, left: "only an older .acr is renamed; Lightroom reads this .xmp as the new raw's settings" };
  try {
    const to = await freeName(file);
    await fs.rename(file, to);
    return { file, renamed_to: to };
  } catch (err) {
    return { file, left: `it could not be renamed (${(err as Error).message}); Lightroom may take it for the new raw's` };
  }
}

/** After an overwriting export placed `placed`: the older sidecars beside each raw of it. `written`: this run's files, lower case. */
export async function oldSidecars(placed: readonly Placed[], written: ReadonlySet<string>): Promise<OldSidecar[]> {
  const out: OldSidecar[] = [];
  for (const { file: raw } of placed.filter((p) => p.status !== "skipped" && isRaw(p.file))) {
    const folder = path.dirname(raw);
    let there: string[];
    try {
      there = await fs.readdir(folder);
    } catch (err) {
      // The raw is placed already: a folder that cannot be listed must not make its export a failure (Greptile, PR #430).
      out.push({ file: raw, left: `whether an older .acr or .xmp is beside it is not known: the folder could not be listed (${(err as Error).message})` });
      continue;
    }
    const beside = there.map((n) => path.join(folder, n)).filter((f) => stemOf(f) === stemOf(raw));
    const other = beside.find((f) => isRaw(f) && !same(f, raw));
    for (const file of beside.filter((f) => isSidecar(f) && !written.has(f.toLowerCase()))) {
      out.push(other === undefined ? await setAside(file) : { file, left: `it may belong to ${path.basename(other)}` });
    }
  }
  return out;
}
