// GitHub issue #336: the exposure brackets of lr_find_duplicates (mcp\brackets.ts) and their picture check
// (metrics\tone-order.ts), on a drawn landscape re-exposed in linear light. The exposures and time gaps are of real brackets
// (docs\reports\phase11\BRACKETS-PRESETS.md "Measured before the run").

import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { describeBracket, findBrackets, mergeSource, type Exposure } from "../src/mcp/brackets.js";
import { groupSamples, type Sample } from "../src/mcp/tools-duplicates.js";
import { dHash, toneAgreement, toneCells } from "../src/metrics/index.js";

/** A bright sky over dark ground, with hills and rocks; `scene` moves them. Exposed `ev` stops up or down. */
async function picture(scene: number, ev = 0): Promise<{ cells: Uint8Array; hash: bigint }> {
  const [w, h] = [320, 208];
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [u, v] = [x / w, y / h];
      const hill = 0.45 + 0.12 * Math.sin(u * 5 * scene + scene) + 0.05 * Math.sin(u * 17 + scene * 3);
      const light = v < hill ? 0.5 - 0.3 * v + 0.12 * Math.sin(u * 9 + v * 11 * scene) : 0.05 + 0.03 * Math.sin(u * 21 * scene) * Math.cos(v * 26 + scene);
      data[y * w + x] = Math.round(255 * Math.min(1, Math.max(0, light) * 2 ** ev) ** (1 / 2.2));
    }
  }
  const jpeg = await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace("srgb").jpeg({ quality: 88 }).toBuffer();
  return { cells: await toneCells(jpeg), hash: await dHash(jpeg) };
}

const one = {} as Record<string, { cells: Uint8Array; hash: bigint }>;
beforeAll(async () => {
  for (const [key, scene, ev] of [["dark", 1, -3], ["normal", 1, 0], ["bright", 1, 3], ["other", 2, 0], ["otherBright", 2, 3], ["black", 1, -14]] as const) one[key] = await picture(scene, ev);
});

const at = (bias: number | undefined, shutter_speed: number): Exposure => ({ shutter_speed, aperture: 9, iso: 64, ...(bias !== undefined ? { bias } : {}) });
const sample = (name: string, seconds: number, look: string, exposure?: Exposure, more: { file?: string; copy_name?: string } = {}): Sample => ({
  seconds, ...one[look]!, exposure, file: more.file ?? name,
  shown: { uuid: name, filename: `${name}.NEF`, ...(more.copy_name ? { copy_name: more.copy_name } : {}), capture_time: null, sharpness: 1, sharpness_evened: 1, clipped_pct: 0, width: 800, height: 533, stale_possible: false },
});
const merge = (filename: string, seconds: number): Sample => ({ ...sample(filename, seconds, "normal", at(0, 0.25)), shown: { ...sample(filename, seconds, "normal").shown, filename } });
const found = (samples: Sample[], window = 5) => {
  const { brackets, rest } = findBrackets(samples, window);
  return { brackets: brackets.map((b) => [...b.frames.flatMap((f) => f.samples), ...b.merges].map((s) => s.shown.uuid).join(" ")), rest: rest.map((s) => s.shown.uuid).join(" "), raw: brackets };
};
const three = (from: number, prefix = "") => [sample(`${prefix}n`, from, "normal", at(0, 0.77)), sample(`${prefix}d`, from + 3.8, "dark", at(-3, 0.10000000657709)), sample(`${prefix}b`, from + 6.9, "bright", at(3, 6))];

describe("toneAgreement", () => {
  it("is high across six stops of one scene and low for another", () => {
    expect(toneAgreement(one["dark"]!.cells, one["bright"]!.cells).share).toBeGreaterThan(0.95);
    expect(toneAgreement(one["normal"]!.cells, one["other"]!.cells).share).toBeLessThan(0.8);
    expect(toneAgreement(one["black"]!.cells, one["normal"]!.cells)).toEqual({ share: 0, pairs: 0 });
  });
});

describe("findBrackets", () => {
  it("lists a dark, a normal and a bright frame as one bracket, darkest first and with no keeper", () => {
    const r = found(three(0));
    expect(r).toMatchObject({ brackets: ["n d b"], rest: "" });
    const d = describeBracket(r.raw[0]!, true);
    expect(d).toMatchObject({ merges: [], needs_review: false, review_reasons: [], frames: [{ uuid: "d", ev: 0, bias: -3, shutter_speed: 0.1 }, { uuid: "n" }, { uuid: "b", ev: 5.91 }] });
    expect(d).not.toHaveProperty("suggested_keeper");
    expect(describeBracket(r.raw[0]!, false)).toMatchObject({ needs_review: true, review_reasons: ["incomplete"] });
  });

  it("counts the gap from frame to frame, from the end of a long exposure", () => {
    expect(found([sample("b", 0, "bright", at(3, 30)), sample("n", 36, "normal", at(0, 4)), sample("d", 44, "dark", at(-3, 0.5))]).brackets).toEqual(["b n d"]);
    expect(found([sample("n", 0, "normal", at(0, 0.77)), sample("d", 12, "dark", at(-3, 0.1))]).brackets).toEqual([]);
    expect(found([sample("n", 0, "normal", at(0, 0.77)), sample("d", 12, "dark", at(-3, 0.1))], 15).brackets).toEqual(["n d"]);
  });

  it("starts a new bracket when an exposure comes again", () => {
    expect(found([...three(0), ...three(12, "2")]).brackets).toEqual(["n d b", "2n 2d 2b"]);
  });

  it("does not join two scenes shot within seconds", () => {
    expect(found([sample("n", 0, "normal", at(0, 0.77)), sample("x", 2, "otherBright", at(3, 6))])).toMatchObject({ brackets: [], rest: "n x" });
    expect(found([sample("d", 0, "dark", at(-3, 0.1)), sample("x", 2, "other", at(0, 0.77)), sample("b", 4, "bright", at(3, 6))])).toMatchObject({ brackets: ["d b"], rest: "x" });
  });

  it("leaves a burst alone, also when auto exposure moved it, so its groups stay as they were", () => {
    const burst = [sample("a", 0, "normal", at(0, 0.01)), sample("b", 0.3, "normal", at(0, 0.0125)), sample("c", 0.6, "normal", at(0, 0.016)), sample("e", 0.9, "normal"), sample("i", 2, "bright", { ...at(0, 0.01), iso: 640 })];
    const { brackets, rest } = findBrackets(burst, 5);
    expect(brackets).toEqual([]);
    expect(groupSamples(rest, 5, 10)).toEqual(groupSamples(burst, 5, 10));
  });

  it("takes exposures a stop apart with no noted bias, and says so", () => {
    const r = found([sample("d", 0, "dark", at(undefined, 0.1)), sample("n", 1, "normal", at(undefined, 0.77))]);
    expect(r.brackets).toEqual(["d n"]);
    expect(describeBracket(r.raw[0]!, true)["review_reasons"]).toEqual(["no_bracket_bias"]);
  });

  it("trusts the noted bias when a frame is too dark to compare, and not without one", () => {
    const r = found([sample("k", 0, "black", at(-3, 0.1)), sample("n", 1, "normal", at(0, 0.77))]);
    expect(describeBracket(r.raw[0]!, true)["review_reasons"]).toEqual(["picture_unclear"]);
    expect(found([sample("k", 0, "black", at(undefined, 0.1)), sample("n", 1, "normal", at(undefined, 0.77))]).brackets).toEqual([]);
  });

  it("keeps a frame's virtual copies with it, and compares the copy that fits", () => {
    const copy = sample("c", 0, "other", at(0, 0.77), { file: "n", copy_name: "Copy 1" });
    const r = found([copy, ...three(0)]);
    expect(r.brackets).toEqual(["c n d b"]);
    expect(describeBracket(r.raw[0]!, true)["frames"]).toHaveLength(4);
  });

  it("lists an HDR merge with the frame it is named after, alone or in a bracket, else by its capture time", () => {
    expect(found([...three(0), merge("N-HDR.dng", 6.9)]).brackets).toEqual(["n d b N-HDR.dng"]);
    expect(found([three(0)[0]!, merge("n-HDR-2.dng", 6.9)]).brackets).toEqual(["n n-HDR-2.dng"]);
    expect(found([...three(0).slice(1), merge("n-HDR.dng", 6.9)]).brackets).toEqual(["d b n-HDR.dng"]);
    expect(found([three(0)[0]!, merge("n-HDR.dng", 9000)])).toMatchObject({ brackets: [], rest: "n n-HDR.dng" });
  });

  it("gives a merge to the source beside it when two folders use one file name, and to none when it cannot tell", () => {
    const inFolder = (dir: string, s: Sample, filename = s.shown.filename!): Sample => ({ ...s, file: `${dir}\\${filename}`, shown: { ...s.shown, uuid: `${dir}/${s.shown.uuid}`, filename } });
    const [a, b] = [inFolder("A", three(0)[0]!), inFolder("B", sample("n", 60, "other", at(0, 0.77)))];
    expect(found([a, b, inFolder("B", merge("n-HDR.dng", 60))]).brackets).toEqual(["B/n B/n-HDR.dng"]);
    expect(found([a, b, inFolder("C", merge("n-HDR.dng", 60))])).toMatchObject({ brackets: [], rest: "A/n B/n C/n-HDR.dng" });
    // A raw and its JPEG are one shot, not two places.
    expect(found([a, inFolder("A", three(0)[0]!, "n.JPG"), inFolder("A", merge("n-HDR.dng", 0))]).brackets).toHaveLength(1);
  });

  it("knows Lightroom's names for a merge", () => {
    expect(["a_1-HDR.dng", "a_1-HDR-2.dng", "A_1-HDR-Edit.tif", "a-HDR-Pano.dng", "HDR.dng", "a_1.NEF", null].map(mergeSource)).toEqual(["a_1", "a_1", "a_1", null, null, null, null]);
  });
});
