// Where a camera raw keeps the JPEGs the camera made (GitHub issue #405), read from the file's own tables, so that a
// card can be looked through before import, with Lightroom closed. No raw data is decoded: that stays Lightroom's job
// (.claude\rules\01-stack.md "Images"). Three layouts:
// - TIFF tables: NEF, ARW, CR2, DNG, PEF and others; RW2 has header number 0x55 and its JPEG in tag 0x2E; ORF has header
//   numbers of its own [upstream claim: exiftool, lib/Image/ExifTool.pm:8678-8680 and PanasonicRaw.pm:198-208 on GitHub].
// - RAF: the JPEG's place and length at byte 84 [upstream claim: exiftool, FujiFilm.pm ProcessRAF, unpack('x84NN')].
// - CR3: boxes; the full-size JPEG is the first track's sample, a smaller one is in the PRVW box, and CMT1 and CMT2 hold
//   the Exif tables [upstream claim: https://github.com/lclevy/canon_cr3 readme.md, "PRVW" and the box tree].
// Which of a real camera's JPEGs come out is [unverified] until files:check part 405 has run on Jim's NEF; the other
// makers' files are tested only as built by engine\tests\raw-container.test.ts.

import fs from "node:fs/promises";

/** The start of the file that is read at once; the Exif tables of a NEF lie in it (library\capture-date.ts). */
const HEAD_BYTES = 1 << 20;
const MAX_JPEG_BYTES = 64 * 1024 * 1024;
const MAX_TABLES = 32;
const MAX_ENTRIES = 1000;

/** `len` bytes at `off`; throws a RangeError past the end. */
type Read = (off: number, len: number) => Promise<Buffer>;
type Span = { at: number; length: number };
export type EmbeddedJpeg = Span & { width: number; height: number };
export type RawContainer = {
  /** The JPEGs an image program can read, the largest last. */
  jpegs: EmbeddedJpeg[];
  /** The raw's own orientation tag (1-8). */
  orientation: number | null;
  /** What library\capture-date.ts reads the date and the exposure from. */
  exif: Buffer;
  /** The whole JPEG's bytes. */
  bytes: (jpeg: Span) => Promise<Buffer>;
};

const SIZES: Readonly<Record<number, number>> = { 3: 2, 4: 4, 13: 4 };
const TAG = { compression: 0x103, stripAt: 0x111, orientation: 0x112, stripLength: 0x117, subTables: 0x14a, jpegAt: 0x201, jpegLength: 0x202, panasonicJpeg: 0x2e } as const;

async function tiffTables(read: Read): Promise<{ spans: Span[]; orientation: number | null }> {
  const head = await read(0, 8);
  const le = head.toString("latin1", 0, 2) === "II";
  const u16 = (b: Buffer, o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (b: Buffer, o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const spans: Span[] = [];
  let orientation: number | null = null;
  const queue = [u32(head, 4)];
  const seen = new Set<number>([0]);
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    if (seen.has(at) || seen.size > MAX_TABLES) continue;
    seen.add(at);
    // One table that points past the end does not hide the JPEGs of the others.
    try {
      const n = u16(await read(at, 2), 0);
      if (n > MAX_ENTRIES) continue;
      const table = await read(at + 2, n * 12 + 4);
      const entries = new Map(Array.from({ length: n }, (_, i) => [u16(table, i * 12), i * 12] as const));
      const numbers = async (tag: number): Promise<number[]> => {
        const e = entries.get(tag);
        const size = e === undefined ? undefined : SIZES[u16(table, e + 2)];
        if (e === undefined || size === undefined) return [];
        const count = Math.min(u32(table, e + 4), MAX_ENTRIES);
        const values = count * size <= 4 ? table.subarray(e + 8, e + 12) : await read(u32(table, e + 8), count * size);
        return Array.from({ length: count }, (_, i) => (size === 2 ? u16(values, i * 2) : u32(values, i * 4)));
      };
      const [turned] = await numbers(TAG.orientation);
      if (seen.size === 2 && turned !== undefined && turned >= 1 && turned <= 8) orientation = turned; // the first table's
      const [jpegAt, jpegLength] = [(await numbers(TAG.jpegAt))[0], (await numbers(TAG.jpegLength))[0]];
      if (jpegAt !== undefined && jpegLength !== undefined) spans.push({ at: jpegAt, length: jpegLength });
      const [stripAt, stripLength] = [await numbers(TAG.stripAt), await numbers(TAG.stripLength)];
      // 6 and 7 are JPEG; a raw image may be a lossless JPEG, which jpegSize() passes over.
      if ([6, 7].includes((await numbers(TAG.compression))[0] ?? 0) && stripAt.length === 1 && stripLength.length === 1) spans.push({ at: stripAt[0]!, length: stripLength[0]! });
      const panasonic = entries.get(TAG.panasonicJpeg);
      if (u16(head, 2) === 0x55 && panasonic !== undefined) spans.push({ at: u32(table, panasonic + 8), length: u32(table, panasonic + 4) });
      queue.push(...(await numbers(TAG.subTables)), u32(table, n * 12));
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
    }
  }
  return { spans, orientation };
}

type Box = { type: string; at: number; end: number };
async function boxes(read: Read, from: number, end: number): Promise<Box[]> {
  const out: Box[] = [];
  for (let at = from; at + 8 <= end && out.length < MAX_ENTRIES; ) {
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

const CANON_TABLES = "85c0b687820f11e08111f4ce462b6a48";
const CANON_PREVIEW = "eaf42b5e1c984b88b9fbb7dc406e4d16";

async function canonTrack(read: Read, track: Box): Promise<Span | null> {
  let within: Box | undefined = track;
  for (const type of ["mdia", "minf", "stbl"]) within = within && (await boxes(read, within.at, within.end)).find((b) => b.type === type);
  if (within === undefined) return null;
  const table = await boxes(read, within.at, within.end);
  const [sizes, long, short] = ["stsz", "co64", "stco"].map((t) => table.find((b) => b.type === t));
  const offsets = long ?? short;
  if (sizes === undefined || offsets === undefined) return null;
  const all = (await read(sizes.at + 4, 4)).readUInt32BE(0); // one size for all samples, or 0 and a list
  const length = all > 0 ? all : (await read(sizes.at + 12, 4)).readUInt32BE(0);
  return { at: long ? Number((await read(long.at + 8, 8)).readBigUInt64BE(0)) : (await read(offsets.at + 8, 4)).readUInt32BE(0), length };
}

async function canon(read: Read, size: number): Promise<{ spans: Span[]; orientation: number | null; exif: Buffer }> {
  const spans: Span[] = [];
  let orientation: number | null = null;
  let exif = Buffer.alloc(0);
  const uuid = async (b: Box): Promise<string> => (b.type === "uuid" && b.end - b.at >= 16 ? (await read(b.at, 16)).toString("hex") : "");
  for (const top of await boxes(read, 0, size)) {
    if ((await uuid(top)) === CANON_PREVIEW) {
      const near = await read(top.at + 16, Math.min(64, top.end - top.at - 16));
      const p = near.indexOf("PRVW", 0, "latin1");
      if (p >= 4) spans.push({ at: top.at + 16 + p + 20, length: near.readUInt32BE(p + 16) });
    }
    if (top.type !== "moov") continue;
    for (const b of await boxes(read, top.at, top.end)) {
      const track = b.type === "trak" ? await canonTrack(read, b) : null;
      if (track) spans.push(track);
      if ((await uuid(b)) !== CANON_TABLES) continue;
      for (const t of await boxes(read, b.at + 16, b.end)) {
        const table = async (): Promise<Buffer> => read(t.at, Math.min(t.end - t.at, HEAD_BYTES));
        if (t.type === "CMT1") orientation = (await tiffTables(within(await table()))).orientation;
        if (t.type === "CMT2") exif = Buffer.from(await table());
      }
    }
  }
  return { spans, orientation, exif };
}

const within = (b: Buffer): Read => async (off, len) => {
  if (off + len > b.length) throw new RangeError("past the end");
  return b.subarray(off, off + len);
};

/** Width and height from the JPEG's frame header; null for what is no JPEG, or a lossless one (raw data). */
async function jpegSize(read: Read, { at, length }: Span): Promise<{ width: number; height: number } | null> {
  try {
    if (length < 4 || length > MAX_JPEG_BYTES || (await read(at, 2)).readUInt16BE(0) !== 0xffd8) return null;
    await read(at + length - 1, 1); // all of it is in the file
    for (let off = at + 2, n = 0; off + 9 < at + length && n < 200; n++) {
      const s = await read(off, 9);
      const marker = s[1]!;
      if (s[0] !== 0xff) return null;
      if (marker >= 0xc0 && marker <= 0xc2) return { height: s.readUInt16BE(5), width: s.readUInt16BE(7) };
      if (marker === 0xda || (marker >= 0xc3 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))) return null;
      off += marker === 0xff ? 1 : 2 + s.readUInt16BE(2);
    }
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
  return null;
}

/** The JPEGs in `file`, by the layout its first bytes say it has. Throws for a file of another kind, or one cut off. */
export async function readRawContainer(file: string): Promise<RawContainer> {
  const size = (await fs.stat(file)).size;
  const fh = await fs.open(file, "r");
  const from = async (off: number, len: number): Promise<Buffer> => {
    if (off < 0 || len < 0 || off + len > size) throw new RangeError("past the end of the file");
    const b = Buffer.alloc(len);
    for (let got = 0; got < len; ) {
      const { bytesRead } = await fh.read(b, got, len - got, off + got);
      if (bytesRead === 0) throw new RangeError("the file ends early");
      got += bytesRead;
    }
    return b;
  };
  try {
    const head = await from(0, Math.min(HEAD_BYTES, size));
    const read: Read = async (off, len) => (off >= 0 && off + len <= head.length ? head.subarray(off, off + len) : from(off, len));
    let found: { spans: Span[]; orientation: number | null; exif: Buffer };
    if (head.toString("latin1", 0, 15) === "FUJIFILMCCD-RAW") {
      const span = { at: head.readUInt32BE(84), length: head.readUInt32BE(88) };
      found = { spans: [span], orientation: null, exif: await read(span.at, Math.min(span.length, HEAD_BYTES)) };
    } else if (head.toString("latin1", 4, 12) === "ftypcrx ") found = await canon(read, size);
    else if (/^(II|MM)$/.test(head.toString("latin1", 0, 2))) found = { ...(await tiffTables(read)), exif: head };
    else throw new Error("it is not a raw file whose layout the engine knows");
    const jpegs: EmbeddedJpeg[] = [];
    for (const span of found.spans) {
      const dims = await jpegSize(read, span);
      if (dims) jpegs.push({ ...span, ...dims });
    }
    jpegs.sort((a, b) => a.width * a.height - b.width * b.height);
    return { jpegs, orientation: found.orientation, exif: found.exif, bytes: async (j) => withFile(file, j) };
  } finally {
    await fh.close();
  }
}

/** Read apart from the tables, so that no file on the card stays open between the two. */
async function withFile(file: string, { at, length }: Span): Promise<Buffer> {
  const fh = await fs.open(file, "r");
  try {
    const b = Buffer.alloc(length);
    const { bytesRead } = await fh.read(b, 0, length, at);
    return b.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}
