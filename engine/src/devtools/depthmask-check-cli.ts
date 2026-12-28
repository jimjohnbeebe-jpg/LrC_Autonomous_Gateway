// `npm run depthmask:check` (GitHub issue #361): a depth range on a raw without a depth map in Lightroom is refused and
// leaves nothing. Set-up, needs and results folder: photo-check.ts. It asks nothing. Report: docs\reports\phase11\
// DEPTH-MASK-361.md.

import { MASK_TABLE_KEY } from "../params/index.js";
import { call, step, type Json } from "./library-check.js";
import { runPhotoCheck, type PhotoCheck } from "./photo-check.js";

async function run(c: PhotoCheck): Promise<void> {
  const uuid = c.uuids[0] as string;
  const table = async (): Promise<string> => JSON.stringify((await c.client.request("get_settings", { photo_uuid: uuid })).settings[MASK_TABLE_KEY] ?? []);
  let session = "";
  const create = (args: Json): Promise<Json> => call(c.tools, "lr_create_mask", { session_id: session, rationale: "depthmask:check", return_image: "none", ...args });
  let before = "";
  await step(c, "one linear mask", async () => {
    await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await call(c.tools, "lr_begin_session", { max_passes: 5, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    session = String(begun["session_id"] ?? "");
    const made = await create({ kind: "linear", name: "AVG depth other", geometry: { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.9 } }, sliders: { "local.exposure": -0.3 } });
    before = await table();
    return { checks: { "it was made": made["mask"] !== undefined }, detail: { begun, made } };
  });
  for (const [name, depth_range] of [["near", [0, 0, 0.3, 0.45]], ["far", [0.55, 0.7, 1, 1]]] as const) {
    await step(c, `a depth range, ${name}: refused, the masks as before`, async () => {
      const j = await create({ kind: "depth_range", name: `AVG depth ${name}`, geometry: { depth_range: [...depth_range] }, sliders: { "local.exposure": -1 } });
      const now = await table();
      return { checks: { "DEPTH_MAP_MISSING": j["code"] === "DEPTH_MAP_MISSING", "it names other masks": /background or subject/.test(String(j["message"])), "the masks are as before": now === before }, detail: { answer: j, before, now } };
    });
  }
  await step(c, "the refusals used no pass, and the session goes back", async () => {
    const next = await create({ kind: "radial", name: "AVG depth next", geometry: { left: 0.2, top: 0.2, right: 0.5, bottom: 0.5 }, sliders: { "local.exposure": 0.3 } });
    const reverted = await call(c.tools, "lr_end_session", { session_id: session, outcome: "revert" });
    return { checks: { "the next mask is pass 2": next["pass"] === "2/5", "no mask is left": ["[]", "{}"].includes(await table()) }, detail: { next, reverted } };
  });
}

runPhotoCheck({ name: "depthmask:check", title: "Depth mask check", files: ["20260906-_OZ80005.NEF"], lightroom: "16.0", run });
