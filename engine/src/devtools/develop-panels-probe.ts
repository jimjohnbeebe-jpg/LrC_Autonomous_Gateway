// `npm run develop-panels:probe` (GitHub issue #309 group 2): what the full check (develop-panels-check.ts) takes for
// granted, tried first, one thing at a time, on raws just imported; no questions. Each step says beforehand what is
// expected and what another result would mean. After a failed `basic` step the rest is not run: it rests on that step.
// Also the guard of both commands: `--build <commit>` is the build the run is meant for.
// Report: docs\reports\phase11\DEVELOP-309.md "Probe".

import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { brightness, difference, type Area } from "./develop-panels-chart.js";
import type { Check } from "./develop-panels-check.js";
import { call, step, type Json } from "./library-check.js";

type Seen = { checks: Record<string, boolean>; detail: unknown };
export type ProbeStep = { name: string; basic?: true; expect: string; otherwise: string; run: (c: Check) => Promise<Seen> };

const ALL: Area = [0, 0, 1, 1];
const SKY: Area = [0.02, 0.02, 0.98, 0.1];
const WHITE = ["Temperature", "Tint"];
const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const first = (j: Json): Json => list(j["photos"])[0] ?? {};
const status = (j: Json): unknown => first(j)["status"];

async function develop(c: Check, uuid: string): Promise<Json> {
  return obj(first(await call(c.tools, "lr_get_metadata", { uuids: [uuid], raw: true }))["develop"]);
}
const sdkOf = async (c: Check, uuid: string): Promise<Json> => obj((await develop(c, uuid))["sdk"]);
/** The white balance as Lightroom reports it now: Adobe's API leaves the two numbers out at times (step "a raw just imported"). */
const white = (sdk: Json): Json => ({ WhiteBalance: sdk["WhiteBalance"] ?? null, Temperature: sdk["Temperature"] ?? null, Tint: sdk["Tint"] ?? null });
const changedKeys = (a: Json, b: Json): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !isDeepStrictEqual(a[k], b[k])).sort();
const besidesWhite = (keys: unknown[]): unknown[] => keys.filter((k) => !WHITE.includes(String(k)) && !["temperature", "tint"].includes(String(k)));

export const PROBE: readonly ProbeStep[] = [
  {
    name: "a raw just imported is read as raw",
    basic: true,
    expect: "Both raws are read; Lightroom reports no Temperature or Tint for them, as in runs 1 and 2.",
    otherwise: "The engine still refuses such a raw: the fix in params\\pipeline.ts is wrong or not in this build.",
    run: async (c) => {
      const seen = await Promise.all([c.photos.hills, c.photos.rocks].map((u) => develop(c, u)));
      return { checks: { "both read": seen.every((d) => typeof obj(d["settings"])["exposure"] === "number") }, detail: seen.map((d) => ({ white: white(obj(d["sdk"])), profile: obj(d["sdk"])["CameraProfile"], error: d["settings_error"] ?? null })) };
    },
  },
  {
    name: "Lightroom takes an edit on it, and the snapshot takes it back",
    basic: true,
    expect: "Exposure 1 reads back, the picture is brighter, and the snapshot puts every setting back. Temperature may appear by itself (recorded).",
    otherwise: "Allowing the edit is not enough: Lightroom does not take or undo one on a raw in this state, and no tool may write to it yet.",
    run: async (c) => {
      const uuid = c.photos.hills;
      const [first_read, before] = [await develop(c, uuid), await c.render(uuid, "probe-start")];
      const start = obj(first_read["sdk"]);
      const set = await call(c.tools, "lr_set_develop_settings", { uuids: [uuid], settings: { Exposure2012: 1 } });
      const edited = await sdkOf(c, uuid);
      const after = await c.render(uuid, "probe-exposure");
      const rendered = await sdkOf(c, uuid);
      const undo = await call(c.tools, "lr_apply_snapshot", { uuid, snapshot_id: obj(first(set)["snapshot"])["id"], confirm: true });
      const last_read = await develop(c, uuid);
      const back = obj(last_read["sdk"]);
      const [b, a] = [await brightness(before, ALL), await brightness(after, ALL)];
      // Judged by the settings the engine reads; Lightroom may restamp keys of its own, which are only recorded.
      const differing = changedKeys(obj(first_read["settings"]), obj(last_read["settings"]));
      return {
        checks: { taken: status(set) === "set" && edited["Exposure2012"] === 1, "still there after a render": rendered["Exposure2012"] === 1, brighter: a > b * 1.15, "put back": last_read["settings"] !== null && besidesWhite(differing).length === 0 },
        detail: { white: { start: white(start), edited: white(edited), rendered: white(rendered), back: white(back) }, brightness: [b, a], differing, sdk_keys_changed: changedKeys(start, back), set, undo },
      };
    },
  },
  {
    name: "an edit made while Lightroom still loads a raw in Develop",
    basic: true,
    expect: "The write waits until Temperature is there, and Exposure 1 is still there 3 s later (without the wait it was lost 4 of 4 times, DEVELOP-309.md \"Probe\").",
    otherwise: "The plugin's wait (Develop.lua stillLoading) does not work: edits on a raw just opened can be lost.",
    run: async (c) => {
      const uuid = c.photos.rocks;
      const start = await sdkOf(c, uuid);
      await c.select(uuid);
      const at_write = await sdkOf(c, uuid);
      const set = await call(c.tools, "lr_set_develop_settings", { uuids: [uuid], settings: { Exposure2012: 1 } });
      const edited = await sdkOf(c, uuid);
      await new Promise((r) => setTimeout(r, 3000));
      const later = await sdkOf(c, uuid);
      const undo = await call(c.tools, "lr_apply_snapshot", { uuid, snapshot_id: obj(first(set)["snapshot"])["id"], confirm: true });
      const back = await sdkOf(c, uuid);
      return {
        checks: { taken: status(set) === "set" && edited["Exposure2012"] === 1, "still there 3 s later": later["Exposure2012"] === 1, "put back": back["Exposure2012"] === start["Exposure2012"] },
        detail: { white: { start: white(start), at_write: white(at_write), edited: white(edited), later: white(later) }, exposure: [edited["Exposure2012"], later["Exposure2012"], back["Exposure2012"]], set, undo },
      };
    },
  },
  {
    name: "the check opens a photo in Develop",
    basic: true,
    expect: "Each raw opens, through its own folder.",
    otherwise: 'Selecting through the folder does not work here. "Lightroom did not select photo" means Lightroom still runs the older plugin.',
    run: async (c) => {
      const opened: Json[] = [];
      for (const uuid of [c.photos.rocks, c.photos.hills]) {
        await c.select(uuid);
        const now = await call(c.tools, "lr_get_active_photo_context", {});
        opened.push({ uuid, active: now["uuid"] ?? obj(now["photo"])["uuid"] ?? now });
      }
      return { checks: { "the photo asked for is the active one": opened.every((o) => o["active"] === o["uuid"]) }, detail: opened };
    },
  },
  {
    name: "an edit session on it",
    expect: "A session begins, one step is taken, and the revert leaves nothing but perhaps the temperature different (recorded).",
    otherwise: "Editing by session on a fresh raw needs its own fix; the tools outside a session are not affected.",
    run: async (c) => {
      const begun = await call(c.tools, "lr_begin_session", { max_passes: 2, return_image: "none" });
      const session_id = begun["session_id"];
      const took = await call(c.tools, "lr_step", { session_id, settings: { shadows: 20 }, rationale: "develop-panels:probe", return_image: "none" });
      const end = await call(c.tools, "lr_end_session", { session_id, outcome: "revert" });
      const differing = obj(end["revert"])["differing"];
      return { checks: { begun: typeof session_id === "string", "the step taken": list(took["applied"]).some((a) => a["name"] === "shadows"), reverted: Array.isArray(differing) && besidesWhite(differing).length === 0 }, detail: { begun, took, end } };
    },
  },
  {
    name: "Lens Blur",
    expect: "On at 90 reads back, and the picture changes.",
    otherwise: "lr_set_lens_blur does not work as built; the other tools are not affected.",
    run: async (c) => {
      const uuid = c.photos.hills;
      const before = await c.render(uuid, "probe-blur-start");
      const j = await call(c.tools, "lr_set_lens_blur", { uuids: [uuid], active: true, amount: 90 });
      const lens_blur = obj((await develop(c, uuid))["lens_blur"]);
      const shown = await difference(before, await c.render(uuid, "probe-blur"));
      const off = await call(c.tools, "lr_set_lens_blur", { uuids: [uuid], active: false });
      return { checks: { applied: status(j) === "applied" && lens_blur["active"] === true, "the picture changed": shown > 0.3, "off again": status(off) === "applied" }, detail: { j, lens_blur, shown, off } };
    },
  },
  {
    name: "Point Color",
    expect: "One swatch is added, reads back, and is cleared.",
    otherwise: "lr_edit_point_colors does not work as built; the other tools are not affected.",
    run: async (c) => {
      const uuids = [c.photos.hills];
      const add = await call(c.tools, "lr_edit_point_colors", { uuids, action: "add", swatch: { src_hue: 0.1, src_sat: 0.35, src_lum: 0.4, hue_shift: 1, sat_scale: 0.5, range_amount: 1 } });
      const swatches = list((await develop(c, c.photos.hills))["point_colors"]);
      const clear = await call(c.tools, "lr_edit_point_colors", { uuids, action: "clear" });
      const left = list((await develop(c, c.photos.hills))["point_colors"]);
      return { checks: { added: status(add) === "applied" && swatches.length === 1, cleared: status(clear) === "applied" && left.length === 0 }, detail: { add, swatches, clear, left } };
    },
  },
  {
    name: "slider ranges of a raw",
    expect: "Exposure runs from -5 to 5. Which value temperature has is recorded.",
    otherwise: "lr_get_develop_range does not work on a raw; it worked on the JPEG in run 2.",
    run: async (c) => {
      const j = await call(c.tools, "lr_get_develop_range", { uuid: c.photos.hills });
      const e = obj(obj(j["ranges"])["exposure"]);
      return { checks: { "exposure -5 to 5": e["min"] === -5 && e["max"] === 5 }, detail: j };
    },
  },
  {
    name: "one Sky mask on two photos, in one call",
    expect: "Both photos come back created, and both skies are darker. How long it takes, and whether a photo is left for lack of time, is recorded.",
    otherwise: '"pending" or "not_yet": the full check needs its waiting. "failed": lr_create_mask_batch does not work as built.',
    run: async (c) => {
      const both = [c.photos.hills, c.photos.rocks];
      const sky = async (label: string) => Promise.all(both.map((u, i) => c.render(u, `${label}-${i}`).then((r) => brightness(r, SKY))));
      const before = await sky("probe-sky-before");
      const started = performance.now();
      const j = await call(c.tools, "lr_create_mask_batch", { uuids: both, kind: "sky", sliders: { "local.exposure": -2 } });
      const ms = Math.round(performance.now() - started);
      const after = await sky("probe-sky-after");
      return { checks: { "created on both": list(j["photos"]).length === 2 && list(j["photos"]).every((p) => p["status"] === "created"), "both skies darker": after.every((v, i) => v < (before[i] as number) * 0.8) }, detail: { ms, before, after, j } };
    },
  },
  {
    name: "a Water mask where there is no water",
    expect: "Lightroom finds none, and the photo keeps the masks it had.",
    otherwise: '"created": Lightroom sees water in the rocks or the clouds, so the full check needs another kind or photo.',
    run: async (c) => {
      const uuid = c.photos.rocks;
      const count = async () => list((await sdkOf(c, uuid))["MaskGroupBasedCorrections"]).length;
      const before = await count();
      const j = await call(c.tools, "lr_create_mask_batch", { uuids: [uuid], kind: "landscape_water", sliders: { "local.exposure": -2 } });
      const after = await count();
      return { checks: { "nothing found": status(j) === "nothing_found", "the masks as before": after === before }, detail: { j, before, after } };
    },
  },
];

/** The steps in order, up to the first `basic` one that fails; what was left out is said, not counted as failed. */
export async function runProbe(c: Check, steps: readonly ProbeStep[] = PROBE): Promise<{ not_run: string[] }> {
  for (const [i, s] of steps.entries()) {
    c.say(`Expected: ${s.expect}`);
    await step(c, s.name, () => s.run(c));
    if (c.steps.at(-1)?.ok === true) continue;
    c.say(`  What that means: ${s.otherwise}`);
    if (!s.basic) continue;
    const not_run = steps.slice(i + 1).map((n) => n.name);
    c.say(`Stopped here: the other ${not_run.length} steps rest on this one.`);
    return { not_run };
  }
  return { not_run: [] };
}

/** Why this folder is not the build that `--build <commit>` names, or null when it is. */
export function wrongBuild(argv: readonly string[], head: string, changed: string): string | null {
  const at = argv.indexOf("--build");
  const wanted = at < 0 ? "" : (argv[at + 1] ?? "");
  const here = `this folder is on build ${head.slice(0, 7)}`;
  if (!/^[0-9a-f]{7,40}$/.test(wanted)) return `the command must end with --build and the build Claude Code gave (${here})`;
  if (!head.startsWith(wanted)) return `${here}, not ${wanted}: Claude Code has not put the new build here yet`;
  return changed === "" ? null : `${here}, but files were changed since: ${changed.split("\n").slice(0, 5).join(", ")}`;
}

const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();
/** The commit this folder is on; throws, before anything is sent to Lightroom, when it is not the one asked for. */
export function requireBuild(argv: readonly string[]): string {
  const head = git("rev-parse", "HEAD");
  const why = wrongBuild(argv, head, git("status", "--porcelain", "--untracked-files=no"));
  if (why !== null) throw new Error(`Wrong build: ${why}. Nothing was sent to Lightroom. Tell Claude Code.`);
  return head;
}
