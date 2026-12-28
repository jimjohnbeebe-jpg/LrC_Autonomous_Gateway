// Whether an exported file is what was asked for (GitHub issue #282). JPEG XL and AVIF are not in the SDK Guide's list of
// formats, so what a Lightroom that cannot write them does with the name is [unverified]: the file's first bytes decide, not
// the version. Lightroom Classic 13, the oldest the plugin runs on, is said to export JPEG XL [community:
// https://www.dpreview.com/forums/post/67305379, "Lightroom Classic 13 Exports JpegXL"].

import fs from "node:fs/promises";

/** How the user knows the two. */
export const FORMAT_NAMES = { jxl: "JPEG XL", avif: "AVIF" } as const;
export type CheckedFormat = keyof typeof FORMAT_NAMES;
export const isCheckedFormat = (format: string): format is CheckedFormat => Object.hasOwn(FORMAT_NAMES, format);

/** ISO/IEC 18181-2: a bare codestream starts FF 0A, a container with this box. */
const JXL_BOX = Buffer.from([0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);

/** The format of the file, from its first bytes; null for any other, or a file that cannot be read. */
export async function writtenFormat(file: string): Promise<CheckedFormat | null> {
  const handle = await fs.open(file).catch(() => null);
  if (handle === null) return null;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(64), 0, 64, 0);
    const head = buffer.subarray(0, bytesRead);
    if ((head[0] === 0xff && head[1] === 0x0a) || head.subarray(0, 12).equals(JXL_BOX)) return "jxl";
    // An ISO media file: its first box, "ftyp", lists the brands.
    if (head.toString("latin1", 4, 8) === "ftyp" && /avi[fs]/.test(head.toString("latin1", 8, Math.min(head.length, head.readUInt32BE(0))))) return "avif";
    return null;
  } finally {
    await handle.close();
  }
}
