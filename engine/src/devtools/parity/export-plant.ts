// For Jim's part of the export check (issue #401): three of the photos made 1 EV brighter before the export, so that the check can
// tell by itself whether they are found, and put back afterwards. It said WORKED once although two brightened files were missed
// (docs\reports\phase11\EXPORTS-401.md "Run 5").

import type { Json } from "../library-check.js";
import { describeError } from "../phase1-check.js";
import { Skip, type Kit } from "./check.js";

export const PLANTED_EV = 1;
const WANTED = 3;
/** Scenes with fewer photos are not checked (export-odd.ts MIN_IN_SCENE); with this many, one planted photo is no part of the usual. */
const MIN_SCENE = 6;
/** From this many photos on, up to three of one scene. */
const LONG_SCENE = 16;
const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
export type Planted = { uuid: string; filename: string; was: number };

const refused = (j: Json): string | null => (typeof j["code"] === "string" ? `${j["code"]}: ${String(j["message"])}` : null);

async function write(kit: Kit, uuid: string, exposure: number): Promise<string | null> {
  const out = await kit.call("lr_set_develop_settings", { uuids: [uuid], settings: { [kit.map.sdkKey("exposure") as string]: exposure } });
  if (refused(out)) return refused(out);
  const now = kit.map.fromSdk(await kit.lab.settings(uuid)).settings["exposure"];
  return typeof now === "number" && Math.abs(now - exposure) < 0.02 ? null : `the Exposure reads ${String(now)} after ${exposure} was set`;
}

/** The middle photos of the scenes first, then those a quarter and three quarters into them, so that none are neighbours. */
async function candidates(kit: Kit, scene_id: string): Promise<Json[]> {
  const first = await kit.call("lr_segment_scenes", { scene_id });
  const scenes: Json[][] = [];
  for (let n = 1; n <= Number(first["scenes"]); n++) {
    const shown = (await kit.call("lr_segment_scenes", { scene_id, show: n, limit: 100 }))["shown"] as Json | undefined;
    if (rows(shown?.["list"]).length >= MIN_SCENE) scenes.push(rows(shown?.["list"]));
  }
  const at = (part: number): Json[] => scenes.filter((s) => part === 0.5 || s.length >= LONG_SCENE).map((s) => s[Math.floor(s.length * part)] as Json);
  return [...at(0.5), ...at(0.25), ...at(0.75)];
}

/** Fills `planted` as it goes, so that the caller can put back what was written when this stops half way. */
export async function plant(kit: Kit, scene_id: string, planted: Planted[]): Promise<void> {
  const passed: string[] = [];
  for (const photo of await candidates(kit, scene_id)) {
    if (planted.length === WANTED) break;
    const uuid = String(photo["uuid"]);
    const was = kit.map.fromSdk(await kit.lab.settings(uuid)).settings["exposure"];
    if (typeof was !== "number" || was > 5 - PLANTED_EV) continue;
    const p: Planted = { uuid, filename: String(photo["filename"]), was };
    planted.push(p);
    const problem = await write(kit, uuid, was + PLANTED_EV);
    if (problem) {
      passed.push(`${p.filename}: ${problem}`);
      await write(kit, uuid, was); // in case it was written all the same
      planted.pop();
    }
  }
  kit.finding("planted", { planted, passed });
  if (planted.length === 0) throw new Skip(`no photo could be made brighter for the check; it needs a scene of at least ${MIN_SCENE} photos. ${passed.join("; ")}`);
}

export async function putBack(kit: Kit, planted: readonly Planted[]): Promise<void> {
  await kit.step("the brightened photos are put back", async () => {
    const back: Record<string, string> = {};
    for (const p of planted) back[p.filename] = (await write(kit, p.uuid, p.was).catch((err: unknown) => describeError(err))) ?? "yes"; // one that fails does not keep the others
    return { checks: { "all of them": Object.values(back).every((v) => v === "yes") }, detail: back };
  });
}
