// lr_sync_scenes (issue #401) on a drawn shoot: one edited photo copied to its scene, two blended over a sunset, in Lightroom.

import path from "node:path";
import type { CanonicalSettings, CanonicalValue } from "../../../params/index.js";
import type { Json } from "../../library-check.js";
import { DAY, drawShoot } from "../../drawn-shoot.js";
import type { ParityCheck } from "../check.js";

const EACH = 12;
const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

export const check: ParityCheck = {
  title: "each scene gets the look of its edited photo, a sunset a smooth blend of two",
  issues: [401],
  run: async (kit) => {
    const photos = await kit.photos(await drawShoot(path.join(kit.out, "shoot"), EACH));
    const uuid = (part: number, i: number): string => photos[part * EACH + i]!.uuid;
    const read = async (id: string) => kit.map.fromSdk((await kit.client.request("get_settings", { photo_uuid: id })).settings);
    const edit = async (id: string, values: Record<string, CanonicalValue>): Promise<void> => {
      const now = await read(id);
      await kit.client.request("apply_settings", { photo_uuid: id, settings: kit.map.toSdk(values, { processVersion: now.process_version, pipeline: now.pipeline, hdr: now.hdr }), history_name: "AVG check edit" });
    };
    const all = async (tool: string, first: Json, again: (j: Json) => Json): Promise<{ last: Json; calls: number }> => {
      let last = await kit.call(tool, first);
      let calls = 1;
      for (; last["complete"] === false && calls < 60; calls++) last = await kit.call(tool, again(last));
      return { last, calls };
    };
    const { last: cut } = await all("lr_segment_scenes", { start_date: DAY, end_date: DAY }, (j) => ({ scene_id: j["scene_id"] }));
    const [first, last, lone] = [uuid(3, 0), uuid(3, EACH - 1), uuid(0, 1)];
    let plan: Json = {};

    await kit.step("the plan names what is edited now, and writes nothing", async () => {
      await edit(uuid(0, 0), { contrast: 30, exposure: 0.5 });
      await edit(lone, { contrast: -20 });
      await edit(first, { contrast: 2, vibrance: 0, temperature: 0 });
      await edit(last, { contrast: 40, vibrance: 30, temperature: 40 });
      plan = await kit.call("lr_sync_scenes", { scene_id: cut["scene_id"], scenes: [{ scene: 1, source: uuid(0, 0) }, { scene: 2 }, { scene: 4 }] });
      const [copy, ramp] = rows(plan["scenes"]);
      return {
        checks: {
          "five scenes": cut["scenes"] === 5,
          "scene 1 is copied, its other edited photo left alone": copy?.["look"] === "copy" && copy["photos"] === EACH - 2 && copy["already_edited"] === 1,
          "the sunset is blended": ramp?.["look"] === "ramp" && ramp["photos"] === EACH - 2,
          "scene 2 waits": rows(plan["waiting"]).length === 1,
          "nothing is written": (await read(uuid(0, 2))).settings["contrast"] === 0,
        },
        detail: plan,
      };
    });
    await kit.step("it writes over several calls, each photo with a snapshot", async () => {
      const t0 = performance.now();
      const { last: end, calls } = await all("lr_sync_scenes", { plan_id: plan["plan_id"] }, () => ({ plan_id: plan["plan_id"] }));
      const seconds = Math.round((performance.now() - t0) / 100) / 10;
      kit.finding("sync_scenes", { photos: end["photos"], seconds, calls });
      const snapshots = await kit.call("lr_list_snapshots", { uuid: uuid(0, 2) });
      return { checks: { complete: end["complete"] === true, "none failed": end["failed"] === undefined, "all written": end["done"] === 2 * (EACH - 2), "a snapshot from before": JSON.stringify(snapshots).includes("AVG pre-sync") }, detail: { end, snapshots } };
    });
    await kit.step("Lightroom holds the copied look and a blend that goes one way", async () => {
      const course: CanonicalSettings[] = [];
      for (let i = 0; i < EACH; i++) course.push((await read(uuid(3, i))).settings);
      const goesUp = (name: string): boolean => course.every((s, i) => i === 0 || Number(s[name]) >= Number(course[i - 1]![name]));
      const copied = (await read(uuid(0, 5))).settings;
      return {
        checks: {
          "contrast 30 and exposure +0.5 in scene 1": copied["contrast"] === 30 && copied["exposure"] === 0.5,
          "the other edited photo is as it was": (await read(lone)).settings["contrast"] === -20,
          "scene 3 is untouched": (await read(uuid(2, 0))).settings["contrast"] === 0,
          "contrast, vibrance and warmth go up": ["contrast", "vibrance", "temperature"].every(goesUp),
          "the ends are as edited": course[0]!["contrast"] === 2 && course[EACH - 1]!["contrast"] === 40,
        },
        detail: course.map((s) => ({ contrast: s["contrast"], vibrance: s["vibrance"], temperature: s["temperature"], exposure: s["exposure"] })),
      };
    });
    await kit.step("the same plan again writes nothing, and a changed source stops it", async () => {
      const again = await kit.call("lr_sync_scenes", { plan_id: plan["plan_id"] });
      const next = await kit.call("lr_sync_scenes", { scene_id: cut["scene_id"], scenes: [{ scene: 5, source: uuid(4, 0) }] });
      await edit(uuid(4, 0), { contrast: 11 });
      const refused = await kit.call("lr_sync_scenes", { plan_id: next["plan_id"] });
      return { checks: { "nothing written": again["written"] === 0 && again["complete"] === true, SOURCE_CHANGED: refused["code"] === "SOURCE_CHANGED" }, detail: { again, refused } };
    });
  },
};
