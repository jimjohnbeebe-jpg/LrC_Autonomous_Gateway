// Raw files built byte by byte around real JPEGs, for issue #405's reader: fixtures are never committed (rule 04). They
// follow the layouts src\preview\raw-container.ts names, not a real camera's file.

import sharp from "sharp";

type Entry = [tag: number, type: 3 | 4 | 5 | 7, values: number[]];
const SIZE = { 3: 2, 4: 4, 5: 4, 7: 1 } as const;

/** A picture that is darker at its left edge, so that a turn shows; `seed` moves its bars about. */
export async function picture(width: number, height: number, options: { seed?: number; blur?: number; light?: number } = {}): Promise<Buffer> {
  const { seed = 0, blur = 0, light = 1 } = options;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const bars = Math.sin(u * (9 + seed * 7) + seed) * Math.cos((y / height) * (5 + seed * 3)) * 50 + (((x >> 3) + (y >> 3)) % 2) * 25;
      data.fill(Math.max(0, Math.min(255, (40 + 110 * u + bars) * light)), (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  const s = sharp(data, { raw: { width, height, channels: 3 } });
  return (blur > 0 ? s.blur(blur) : s).jpeg({ quality: 90 }).toBuffer();
}

class Tiff {
  private parts: Buffer[];
  private at = 8;
  private readonly le: boolean;
  constructor(le: boolean, number = 42) {
    this.le = le;
    const h = Buffer.alloc(8);
    h.write(le ? "II" : "MM", "latin1");
    this.w(h, 2, 2, number);
    this.parts = [h];
  }
  private w(b: Buffer, size: number, o: number, v: number) {
    if (size === 1) b[o] = v;
    else if (size === 2) this.le ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o);
    else this.le ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o);
  }
  put(b: Buffer): number {
    const at = this.at;
    this.parts.push(b);
    this.at += b.length;
    return at;
  }
  /** Writes a table and gives its place. */
  table(entries: Entry[], next = 0): number {
    const t = Buffer.alloc(2 + entries.length * 12 + 4);
    this.w(t, 2, 0, entries.length);
    entries.forEach(([tag, type, values], i) => {
      const e = 2 + i * 12;
      const size = SIZE[type];
      const v = Buffer.alloc(Math.max(4, values.length * size));
      values.forEach((n, k) => this.w(v, size, k * size, n));
      this.w(t, 2, e, tag);
      this.w(t, 2, e + 2, type);
      this.w(t, 4, e + 4, type === 5 ? values.length / 2 : values.length);
      if (v.length > 4) this.w(t, 4, e + 8, this.put(v));
      else v.copy(t, e + 8);
    });
    this.w(t, 4, t.length - 4, next);
    return this.put(t);
  }
  done(first: number): Buffer {
    this.w(this.parts[0]!, 4, 4, first);
    return Buffer.concat(this.parts);
  }
}

export type Shot = { orientation?: number; date?: string; subsec?: string; exposure?: [seconds: [number, number], f: [number, number], iso: number] };
const text = (s: string): number[] => [...Buffer.from(`${s}\0`, "latin1")];
const exifEntries = ({ date, subsec, exposure }: Shot): Entry[] => [
  ...(exposure ? ([[0x829a, 5, exposure[0]], [0x829d, 5, exposure[1]], [0x8827, 3, [exposure[2]]]] as Entry[]) : []),
  ...(date ? ([[0x9003, 7, text(date)]] as Entry[]) : []),
  ...(subsec ? ([[0x9291, 7, text(subsec)]] as Entry[]) : []),
];

/** Like a NEF: a small JPEG in the first table's tags, others in sub-tables; `strip`: as one strip, like a DNG's previews. */
export function nef(jpegs: Buffer[], shot: Shot = {}, options: { le?: boolean; strip?: boolean } = {}): Buffer {
  const t = new Tiff(options.le ?? true);
  const exif = t.table(exifEntries(shot));
  const subs = jpegs.map((j) => {
    const at = t.put(j);
    return t.table(options.strip ? [[0x103, 3, [7]], [0x111, 4, [at]], [0x117, 4, [j.length]]] : [[0x103, 3, [6]], [0x201, 4, [at]], [0x202, 4, [j.length]]]);
  });
  // The raw data itself, a lossless JPEG in one strip, must not be taken for a picture.
  const lossless = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc3, 0, 11, 14, 0x27, 0x10, 0x27, 0x10, 1, 0, 0, 0]), Buffer.alloc(500)]);
  const raw = t.table([[0x103, 3, [7]], [0x111, 4, [t.put(lossless)]], [0x117, 4, [lossless.length]]]);
  return t.done(t.table([...(shot.orientation ? ([[0x112, 3, [shot.orientation]]] as Entry[]) : []), [0x14a, 4, [...subs, raw]], [0x8769, 4, [exif]]]));
}

/** RW2: header number 0x55 and the JPEG in tag 0x2E. */
export function rw2(j: Buffer, shot: Shot = {}): Buffer {
  const t = new Tiff(true, 0x55);
  const exif = t.table(exifEntries(shot));
  return t.done(t.table([[0x2e, 7, [...j]], [0x112, 3, [shot.orientation ?? 1]], [0x8769, 4, [exif]]]));
}

export function raf(j: Buffer): Buffer {
  const h = Buffer.alloc(160);
  h.write("FUJIFILMCCD-RAW 0201", "latin1");
  h.writeUInt32BE(h.length, 84);
  h.writeUInt32BE(j.length, 88);
  return Buffer.concat([h, j]);
}

/** The JPEG with an Exif segment of its own. */
export function withExif(j: Buffer, shot: Shot): Buffer {
  const t = new Tiff(false);
  const exif = t.table(exifEntries(shot));
  const block = t.done(t.table([[0x112, 3, [shot.orientation ?? 1]], [0x8769, 4, [exif]]]));
  const app1 = Buffer.alloc(10);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(8 + block.length, 2);
  app1.write("Exif\0\0", 4, "latin1");
  return Buffer.concat([j.subarray(0, 2), app1, block, j.subarray(2)]);
}

const box = (type: string, ...body: Buffer[]): Buffer => {
  const b = Buffer.concat(body);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(b.length + 8, 0);
  h.write(type, 4, "latin1");
  return Buffer.concat([h, b]);
};
const be32 = (...n: number[]): Buffer => {
  const b = Buffer.alloc(n.length * 4);
  n.forEach((v, i) => b.writeUInt32BE(v, i * 4));
  return b;
};

/** CR3: the large JPEG as the first track's sample, the smaller one in the PRVW box, Exif in CMT1 and CMT2. */
export function cr3(large: Buffer, small: Buffer, shot: Shot): Buffer {
  const t1 = new Tiff(true);
  const cmt1 = t1.done(t1.table([[0x112, 3, [shot.orientation ?? 1]]]));
  const t2 = new Tiff(true);
  const cmt2 = t2.done(t2.table(exifEntries(shot)));
  const tables = box("uuid", Buffer.from("85c0b687820f11e08111f4ce462b6a48", "hex"), box("CMT1", cmt1), box("CMT2", cmt2));
  const track = (at: number, length: number) => box("trak", box("mdia", box("minf", box("stbl", box("stsz", be32(0, length, 1)), box("co64", be32(0, 1, 0, at))))));
  const ftyp = box("ftyp", Buffer.from("crx \x00\x00\x00\x01crx isom", "latin1"));
  const prvw = box("PRVW", be32(0, 0x00010000 | 1620, (1080 << 16) | 1, small.length), small);
  const preview = box("uuid", Buffer.from("eaf42b5e1c984b88b9fbb7dc406e4d16", "hex"), be32(0, 1), prvw);
  const size = ftyp.length + box("moov", tables, track(0, 0), track(0, 0)).length + preview.length;
  const lossy = Buffer.alloc(300, 7); // the raw data's track
  const moov = box("moov", tables, track(size + 8, large.length), track(size + 8 + large.length, lossy.length));
  return Buffer.concat([ftyp, moov, preview, box("mdat", large, lossy)]);
}
