// `npm run maskamount:check` (GitHub issue #426): a mask's Amount and Glow and lr_balance_mask in Lightroom. Set-up, needs
// and results folder: photo-check.ts. It asks nothing. Report: docs\reports\phase11\MASK-AMOUNT-426.md.

import { MASK_TABLE_KEY } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, step, type Json } from "./library-check.js";
import { bandDiff } from "./maskgrade-check.js";
import { callShown, runPhotoCheck, type PhotoCheck } from "./photo-check.js";

/** Mask A: full over the top fifth, gone at the middle. Mask B: the bottom. Both in the preview's frame. */
const TOP = { zero: { x: 0.5, y: 0.5 }, full: { x: 0.5, y: 0.2 } };
const BOTTOM = { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.9 } };
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

async function run(c: PhotoCheck): Promise<void> {
  const uuid = c.uuids[0] as string;
  const previews = new PreviewService(c.client);
  let session = "";
  const table = async (): Promise<Json[]> => ((await c.client.request("get_settings", { photo_uuid: uuid })).settings[MASK_TABLE_KEY] as Json[] | undefined) ?? [];
  const entry = async (id: string): Promise<Json> => (await table()).find((e) => e["CorrectionID"] === id) ?? {};
  const render = async (name: string): Promise<Buffer> => {
    const r = await previews.render({ longEdge: 1024, quality: 90, targetUuid: uuid });
    c.save(name, r.jpeg);
    return r.jpeg;
  };
  const pass = (name: string, args: Json) => call(c.tools, name, { session_id: session, rationale: "maskamount:check", return_image: "none", ...args });
  const idOf = (j: Json): string => String((j["mask"] as Json | undefined)?.["id"] ?? "");
  let a = "";
  let b = "";
  let bEntry: Json = {};
  let bare: Buffer = Buffer.alloc(0);
  let full: Buffer = Buffer.alloc(0);

  await step(c, "two gradient masks", async () => {
    await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await call(c.tools, "lr_begin_session", { max_passes: 12, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    session = String(begun["session_id"] ?? "");
    const two = await pass("lr_create_mask", { kind: "linear", name: "AVG amount B", geometry: BOTTOM, sliders: { "local.exposure": -0.5 } });
    bare = await render("no-mask-a.jpg");
    const one = await pass("lr_create_mask", { kind: "linear", name: "AVG amount A", geometry: TOP, sliders: { "local.exposure": 1 } });
    full = await render("a-100.jpg");
    a = idOf(one);
    b = idOf(two);
    bEntry = await entry(b);
    return { checks: { "both masks made": a !== "" && b !== "" }, detail: { begun, one, two } };
  });
  const diffs: Record<string, number> = {};
  for (const amount of [0, 50, 200]) {
    await step(c, `Amount ${amount} %`, async () => {
      const j = await pass("lr_edit_mask", { mask_id: a, amount });
      const now = await render(`a-${amount}.jpg`);
      diffs[amount] = await bandDiff(bare, now, 0, 0.2);
      diffs["100"] = await bandDiff(bare, full, 0, 0.2);
      const outside = await bandDiff(bare, now, 0.55, 1);
      const [d, hundred] = [diffs[amount] as number, diffs["100"]];
      const asExpected = amount === 0 ? d < 0.5 : amount === 50 ? d > 0.2 * hundred && d < 0.9 * hundred : d > 1.1 * hundred;
      return {
        checks: { "written and read back": ((j["mask"] as Json | undefined)?.["amount"] ?? null) === amount, "the strength follows it": asExpected, "nothing changed outside mask A": outside < 1, "mask B's entry is unchanged": same(await entry(b), bEntry) },
        detail: { answer: j, diffs: { ...diffs }, outside, stored: (await entry(a))["CorrectionAmount"] ?? null },
      };
    });
  }
  await step(c, "lr_balance_mask", async () => {
    const before = await table();
    const { json, image } = await callShown(c.tools, "lr_balance_mask", { session_id: session, mask_id: a, amounts: [0, 50, 100] });
    if (image) c.save("balance.jpg", image);
    return { checks: { "a sheet of four": image !== null && (json["amounts"] as unknown[] | undefined)?.length === 4, "the masks are as before": same(await table(), before) }, detail: json };
  });
  let kept = false;
  await step(c, "Glow", async () => {
    const before = await table();
    await pass("lr_edit_mask", { mask_id: a, amount: 100 });
    const plain = await render("glow-0.jpg");
    const j = await pass("lr_edit_mask", { mask_id: a, sliders: { "local.glow": 80 } });
    const stored = (await entry(a))["LocalGlow"] ?? null;
    kept = j["code"] === undefined;
    const glowing = await render("glow-80.jpg");
    const [inside, outside] = [await bandDiff(plain, glowing, 0, 0.2), await bandDiff(plain, glowing, 0.55, 1)];
    // The answer to probe P9 either way: a refusal has to say so and leave the masks as they were.
    const checks = kept ? { "read back as written": typeof stored === "number" && Math.abs(stored - 0.8) < 1e-6, "the render changed inside mask A": inside > 0.5, "and not outside it": outside < 1 } : { "refused, and says so": j["code"] === "WRITE_NOT_TAKEN" && /put back/.test(String(j["message"])) };
    return { checks: { ...checks, "mask B's entry is unchanged": same(await entry(b), bEntry) }, detail: { glow_kept: kept, answer: j, stored, inside, outside, masks_before: before.length } };
  });
  if (kept) {
    await step(c, "Glow at both ends", async () => {
      const seen: Json = {};
      const checks: Record<string, boolean> = {};
      for (const v of [100, -100]) {
        const j = await pass("lr_edit_mask", { mask_id: a, sliders: { "local.glow": v } });
        checks[`${v} is kept`] = Math.abs(Number((await entry(a))["LocalGlow"]) - v / 100) < 1e-6;
        seen[v] = j;
      }
      return { checks, detail: seen };
    });
  }
  await step(c, "the session reverted: no mask is left", async () => {
    const j = await call(c.tools, "lr_end_session", { session_id: session, outcome: "revert" });
    return { checks: { "no masks": (await table()).length === 0 }, detail: j };
  });
  await step(c, "values left on the photo for Jim's look", async () => {
    const begun = await call(c.tools, "lr_begin_session", { max_passes: 2, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    session = String(begun["session_id"] ?? "");
    const j = await pass("lr_create_mask", { kind: "linear", name: "AVG amount look", geometry: TOP, amount: 60, sliders: { "local.exposure": 1, ...(kept ? { "local.glow": 35 } : {}) } });
    const ended = await call(c.tools, "lr_end_session", { session_id: session, outcome: "accept" });
    return { checks: { "the mask was made": idOf(j) !== "" }, detail: { answer: j, ended } };
  });
}

runPhotoCheck({ name: "maskamount:check", title: "Mask Amount and Glow check", files: ["20260907-_OZ80093.NEF"], lightroom: "16.0", run });
