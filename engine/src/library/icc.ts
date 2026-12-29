// The color profile a file holds, by its name in the ICC data, and whether it is the one asked for (issues #351, #398).

import sharp from "sharp";

export const COLOR_SPACES = ["sRGB", "AdobeRGB", "ProPhotoRGB", "DisplayP3"] as const;
export type ColorSpace = (typeof COLOR_SPACES)[number];

/** The profile's own name ("desc" tag of an ICC v2 or v4 profile), or "". */
export function iccName(icc: Buffer | undefined): string {
  if (!icc || icc.length < 132) return "";
  for (let i = 0; i < icc.readUInt32BE(128); i++) {
    const entry = 132 + i * 12;
    if (icc.toString("latin1", entry, entry + 4) !== "desc") continue;
    const at = icc.readUInt32BE(entry + 4);
    if (icc.toString("latin1", at, at + 4) === "desc") return icc.toString("latin1", at + 12, at + 12 + icc.readUInt32BE(at + 8)).replace(/\0.*$/s, "");
    const [length, offset] = [icc.readUInt32BE(at + 20), icc.readUInt32BE(at + 24)];
    return Buffer.from(icc.subarray(at + offset, at + offset + length)).swap16().toString("utf16le");
  }
  return "";
}

/** Lightroom's names: "sRGB IEC61966-2.1", "Adobe RGB (1998)", "ProPhoto RGB", Display P3 [handle: docs\reports\phase11\EXPORT-PRESETS-351.md "Colour space"]. */
const NAMED: Record<ColorSpace, RegExp> = { sRGB: /srgb/i, AdobeRGB: /adobe rgb/i, ProPhotoRGB: /prophoto/i, DisplayP3: /display p3/i };
export const isProfileOf = (space: ColorSpace, profile: string): boolean => NAMED[space].test(profile);

export type PictureFacts = { width: number; height: number; bits: number | null; profile: string };
const BITS: Record<string, number> = { uchar: 8, ushort: 16 };

/** What a picture file says of itself; no pixel is decoded [inference: sharp's metadata()]. */
export async function pictureFacts(file: string): Promise<PictureFacts> {
  const m = await sharp(file, { limitInputPixels: false }).metadata();
  return { width: m.width, height: m.height, bits: BITS[m.depth ?? ""] ?? null, profile: iccName(m.icc) };
}
