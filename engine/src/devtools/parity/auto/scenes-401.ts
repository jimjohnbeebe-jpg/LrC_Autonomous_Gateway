// Scenes (issue #401) and larger batches (issue #369) on 150 drawn photos: are they cut where they were drawn, how long
// does it take, does a call that stopped go on, and does the bridge answer while it works. 150, as their import alone takes about 3 minutes; the times of 500 photos and more
// come from `npm run perf:check -- --batches`, which imports nothing. Calls are cut short here to see them go on.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DAY, PARTS, drawShoot } from "../../drawn-shoot.js";
import type { Json } from "../../library-check.js";
import { beside } from "../../perf-batches.js";
import { TOOL_DEFS } from "../../../mcp/index.js";
import { exportMetadata } from "../../../mcp/tools-export-metadata.js";
import { segmentScenes } from "../../../mcp/tools-scenes.js";
import type { ParityCheck } from "../check.js";

const EACH = 30;
/** Far under the 30 s of a real call, so that a call stops in the middle and the next goes on. */
const SHORT_MS = 2000;
/** The metadata is read faster: 150 photos took 1.03 s once (SCENES-401.md "Observed"). Each call writes at least one photo, however short it is. */
const METADATA_MS = 200;
const days = { start_date: DAY, end_date: DAY };
const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** Calls again until the answer is complete; the last answer, and how many calls. */
async function toTheEnd(one: (args: Json) => Promise<Json>, first: Json, id: "scene_id" | "export_id"): Promise<{ last: Json; calls: number }> {
  let last = await one(first);
  let calls = 1;
  for (; last["complete"] === false && calls < 200; calls++) last = await one({ [id]: last[id] });
  return { last, calls };
}

export const check: ParityCheck = {
  title: "a shoot of 150 photos split by its light, and its metadata in one file",
  issues: [401, 369],
  run: async (kit) => {
    const files = await drawShoot(path.join(kit.out, "shoot"), EACH);
    const t0 = performance.now();
    const photos = await kit.photos(files);
    kit.finding("import", { photos: photos.length, seconds: Math.round((performance.now() - t0) / 100) / 10 });
    let scene_id = "";

    await kit.step("the shoot is cut where it was drawn", async () => {
      const t0 = performance.now();
      const short = async (args: Json): Promise<Json> => (await kit.tools.call((ctx, a: Json) => segmentScenes(ctx, a, { now: () => performance.now(), ms: SHORT_MS }), args)).json;
      const { last, calls } = await toTheEnd(short, days, "scene_id");
      kit.finding("scenes_150_photos", { seconds: Math.round((performance.now() - t0) / 100) / 10, calls, no_preview: last["no_preview"] ?? 0, timing: last["timing"] });
      scene_id = String(last["scene_id"]);
      const list = rows(last["list"]);
      return {
        checks: {
          complete: last["complete"] === true,
          "every photo is in": last["photos"] === files.length,
          "it stopped and went on": calls > 1,
          [`five scenes of ${EACH}`]: JSON.stringify(list.map((s) => s["photos"])) === JSON.stringify(PARTS.map(() => EACH)),
          "for the reasons drawn": JSON.stringify(list.map((s) => s["starts_because"])) === JSON.stringify(PARTS.map((p) => p.starts)),
          "only the sunset drifts": JSON.stringify(list.map((s) => s["drift"] !== undefined)) === JSON.stringify(PARTS.map((p) => "drifts" in p)),
        },
        detail: last,
      };
    });
    await kit.step("the sheet has a row per scene, and cutting again reads nothing", async () => {
      const def = TOOL_DEFS.find((d) => d.name === "lr_segment_scenes");
      const t0 = performance.now();
      const out = await def!.run(kit.tools, { scene_id, sensitivity: "many" });
      const ms = Math.round(performance.now() - t0);
      if (out.image) writeFileSync(path.join(kit.out, "sheet.jpg"), out.image);
      return { checks: { "a sheet": out.image !== undefined, "under 5 s": ms < 5000 }, detail: { ms, sheet: out.json["sheet"], scenes: out.json["scenes"] } };
    });
    await kit.step("150 file names are looked up, and the bridge answers meanwhile", async () => {
      let j: Json = {};
      const time = await beside(kit.client, "file names", photos.length, async () => {
        j = await kit.call("lr_search_photos", { file_names: photos.map((p) => p.filename), limit: 1 });
        return Object.keys((j["by_name"] as { resolved?: object } | undefined)?.resolved ?? {}).length;
      });
      kit.finding("names_150", time);
      return { checks: { "all found": time.done === photos.length, "no ping failed": time.ping_errors === 0 }, detail: { not_yet: j["not_yet"], code: j["code"] } };
    });
    await kit.step("the metadata of 150 photos goes into one file, over as many calls as it takes", async () => {
      let end = { last: {} as Json, calls: 0 };
      const time = await beside(kit.client, "metadata", photos.length, async () => {
        const short = async (args: Json): Promise<Json> => (await kit.tools.call((ctx, a: Json) => exportMetadata(ctx, a, METADATA_MS), args)).json;
        end = await toTheEnd(short, { ...days, folder: kit.out }, "export_id");
        return Number(end.last["exported"] ?? 0);
      });
      kit.finding("metadata_150", { ...time, calls: end.calls });
      const file = JSON.parse(readFileSync(String(end.last["file"]), "utf8")) as { count: number; photos: Json[] };
      return {
        checks: { complete: end.last["complete"] === true, "it stopped and went on": end.calls > 1, "each photo once": new Set(file.photos.map((p) => p["uuid"])).size === photos.length && file.count === photos.length, "no ping failed": time.ping_errors === 0 },
        detail: { ...end.last, calls: end.calls },
      };
    });
  },
};
