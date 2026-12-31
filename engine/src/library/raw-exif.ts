// The Exif tables of a CR3 or RAF (GitHub issue #405), whose place is not at the start of the file as in the other raws,
// for the capture date lr_import_photos names folders and files with. Tags only: no picture and no raw data is read.
// - RAF: in the JPEG the camera made, whose place and length are at byte 84 [upstream claim: exiftool, FujiFilm.pm
//   ProcessRAF, unpack('x84NN')].
// - CR3: boxes; CMT2 in the "moov" box holds the Exif table [upstream claim: https://github.com/lclevy/canon_cr3 readme.md,
//   the box tree].
// Real files of either are [unverified]: engine\tests\raw-exif.test.ts reads only files built by the tests.

import fs from "node:fs/promises";

const MAX_EXIF_BYTES = 1 << 20;
const MAX_BOXES = 1000;
const CANON_TABLES = "85c0b687820f11e08111f4ce462b6a48";

/** `len` bytes at `off`; throws a RangeError past the end. */
type Read = (off: number, len: number) => Promise<Buffer>;
type Box = { type: string; at: number; end: number };

async function boxes(read: Read, from: number, end: number): Promise<Box[]> {
  const out: Box[] = [];
  for (let at = from; at + 8 <= end && out.length < MAX_BOXES; ) {
    const h = await read(at, 8);
    const small = h.readUInt32BE(0);
    const size = small === 1 ? Number((await read(at + 8, 8)).readBigUInt64BE(0)) : small === 0 ? end - at : small;
    const header = small === 1 ? 16 : 8;
    if (size < header || at + size > end) break;
    out.push({ type: h.toString("latin1", 4), at: at + header, end: at + size });
    at += size;
  }
  return out;
}

async function canon(read: Read, size: number): Promise<Buffer | null> {
  const moov = (await boxes(read, 0, size)).find((b) => b.type === "moov");
  for (const b of moov ? await boxes(read, moov.at, moov.end) : []) {
    if (b.type !== "uuid" || b.end - b.at < 16 || (await read(b.at, 16)).toString("hex") !== CANON_TABLES) continue;
    const table = (await boxes(read, b.at + 16, b.end)).find((t) => t.type === "CMT2");
    if (table) return read(table.at, Math.min(table.end - table.at, MAX_EXIF_BYTES));
  }
  return null;
}

/** The bytes that start with the Exif table (CR3) or hold it (RAF, a JPEG); null for another kind of file. Throws for one cut off. */
export async function rawExif(file: string): Promise<Buffer | null> {
  const fh = await fs.open(file, "r");
  try {
    const { size } = await fh.stat();
    const read: Read = async (off, len) => {
      if (off + len > size) throw new RangeError("past the end of the file");
      const b = Buffer.alloc(len);
      const { bytesRead } = await fh.read(b, 0, len, off);
      if (bytesRead < len) throw new RangeError("the file ends early");
      return b;
    };
    const head = await read(0, Math.min(92, size));
    if (head.toString("latin1", 4, 12) === "ftypcrx ") return await canon(read, size);
    if (head.length < 92 || head.toString("latin1", 0, 15) !== "FUJIFILMCCD-RAW") return null;
    return await read(head.readUInt32BE(84), Math.min(head.readUInt32BE(88), MAX_EXIF_BYTES));
  } finally {
    await fh.close();
  }
}
