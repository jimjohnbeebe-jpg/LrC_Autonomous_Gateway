// `npm run mask-copy:probe` without Lightroom: its comparison of two images, and its answer when copies keep the mask,
// lose it, or get it late.

import sharp from "sharp";
import { expect, it } from "vitest";
import { sdkPassthrough, loadDefaultParamMap } from "../src/params/index.js";
import { VERSIONS, answerOf, compareWrong, differingFields, imageDiff, measure, type Lab, type Measured } from "../src/devtools/mask-copy-probe.js";

const flat = (v: number, part = v): Promise<Buffer> =>
  sharp(Buffer.from(Array.from({ length: 100 * 100 * 3 }, (_, i) => (i < 100 * 50 * 3 ? part : v))), { raw: { width: 100, height: 100, channels: 3 } }).png().toBuffer();

it("measures how far two images are apart", async () => {
  expect(await imageDiff(await flat(100), await flat(100))).toEqual({ mean: 0, p999: 0, max: 0 });
  expect(await imageDiff(await flat(100), await flat(100, 120))).toEqual({ mean: 10, p999: 20, max: 20 });
  await expect(imageDiff(await flat(100), await sharp(await flat(100)).resize(50).png().toBuffer())).rejects.toThrow(/same size/);
});

it("names the mask's fields that differ, wherever they are", () => {
  const t = (digest: string, amount: number) => [{ id: "A", amount, parts: [{ digest, what: "image" }] }];
  expect(differingFields(t("x", 1), t("x", 1))).toEqual([]);
  expect(differingFields(t("x", 1), t("y", 2))).toEqual(["amount", "digest"]);
  expect(differingFields(t("x", 1), [])).toEqual(["table"]);
});

it("says what is wrong with an lr_compare_edits answer", () => {
  const good = { variants: [{ status: "compared" }, { status: "compared" }], copies_removed: [{}, {}], selection_restored: true };
  expect(compareWrong(good, true)).toEqual([]);
  expect(compareWrong({ ...good, left_behind: [{}] }, false)).toEqual(["both copies removed", "the photo not changed"]);
  expect(compareWrong({ code: "AI_MASK_UNFINISHED" }, true)).toEqual(["both versions compared", "both copies removed", "selection_restored true"]);
});

it("sends lr_compare_edits settings it takes", () => {
  const map = loadDefaultParamMap();
  const context = { processVersion: "15.4", pipeline: "raw" } as const;
  for (const v of VERSIONS) expect(sdkPassthrough(map, map.toSdk(v.settings, context), context).unranged).toEqual([]);
});

/** Lightroom in small: a grey picture; exposure moves it, the mask darkens its upper half. `onCopy`: how strong the mask is in a copy's nth render. */
function fake(onCopy: (render: number) => number, strength = 20): Lab {
  const photos = new Map([["P", { exposure: 0, mask: 0, copy: false, renders: 0 }]]);
  const at = (uuid: string) => photos.get(uuid)!;
  return {
    render: (uuid) => {
      const p = at(uuid);
      const mask = p.copy ? onCopy(++p.renders) : p.mask;
      return flat(120 + 30 * p.exposure, 120 + 30 * p.exposure - mask);
    },
    apply: async (uuid, s) => void (at(uuid).exposure = s["exposure"] ?? 0),
    addMask: async (uuid) => ((at(uuid).mask = strength), "sky"),
    copy: async (uuid, n) => (photos.set(n, { ...at(uuid), copy: true }), n),
    mask: async (uuid) => [{ digest: at(uuid).copy ? "new" : "old" }],
  };
}
const run = async (lab: Lab): Promise<Measured> => measure(lab, "P", "sky");

it("answers SAME when every copy renders as the photo, though the mask's data differs", async () => {
  const m = await run(fake(() => 20));
  expect(m.compared.map((c) => c.same)).toEqual([true, true, true, true]);
  expect(m.compared[0]!.mask_fields_that_differ).toEqual(["digest"]);
  expect(answerOf([m], 1)).toBe("SAME");
  expect(answerOf([m], 2)).toBe("NOT MEASURED"); // stopped before the second photo
});

it("answers DIFFERENT when a copy loses its mask, at once or only later", async () => {
  expect(answerOf([await run(fake(() => 0))], 1)).toBe("DIFFERENT");
  const late = await run(fake((n) => (n === 2 ? 0 : 20)));
  expect(late.compared.map((c) => c.same)).toEqual([true, false, true, false]);
  expect(answerOf([late], 2)).toBe("DIFFERENT");
});

it("answers NOT MEASURED when the mask does not show or the photo's own renders differ", async () => {
  const faint = await run(fake(() => 0, 2));
  expect(faint.valid).toEqual([expect.stringMatching(/too little/)]);
  expect(answerOf([faint], 1)).toBe("NOT MEASURED");
  const lab = fake(() => 20);
  let n = 0;
  const noisy = await run({ ...lab, render: async (u, name) => (u === "P" && ++n === 3 ? flat(140) : lab.render(u, name)) });
  expect(noisy.valid).toEqual([expect.stringMatching(/two renders/)]);
  expect(answerOf([noisy], 1)).toBe("NOT MEASURED");
});
