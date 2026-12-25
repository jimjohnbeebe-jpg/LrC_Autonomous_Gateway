// `npm run develop-panels:check` (GitHub issue #309 group 2): the steps; the CLI (develop-panels-check-cli.ts) makes the
// photos, connects, asks Jim and puts everything back. Report: docs\reports\phase11\DEVELOP-309.md. As library-check.ts:
// tools are called by name through TOOL_DEFS, so a build without one of the group's PRs says NO instead of crashing.
// What can be measured is measured from renders (develop-panels-chart.ts). `detail` keeps what is not yet known about
// Lightroom (the bokeh numbers, which end of the focus range is near, whether a hidden part renders so).

import { readFileSync } from "node:fs";
import { LINES, brightness, detail, difference, inCrop, leans, type Area, type Colour } from "./develop-panels-chart.js";
import { call, step, type Json, type StepLog } from "./library-check.js";

/** `hills`, `rocks`: raws (coloured hills under a sky; grey rocks, no snow); `chart`: the JPEG of leaning lines; `chartCopy`: its virtual copy. */
export type Photos = { hills: string; rocks: string; chart: string; chartCopy: string; rocksName: string };
export type Check = StepLog & {
  photos: Photos;
  outDir: string;
  render: (uuid: string, label: string) => Promise<Buffer>;
  /** Opens the photo in Develop, alone, and leaves it there. */
  select: (uuid: string) => Promise<unknown>;
  ask: (q: string) => Promise<string>;
  answers: string[];
  /** Between two calls for a mask Lightroom was still computing. */
  pause?: () => Promise<unknown>;
};

const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const first = (j: Json): Json => list(j["photos"])[0] ?? {};
const statuses = (j: Json): unknown[] => list(j["photos"]).map((p) => p["status"]);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const near = (a: unknown, b: number, by = 0.001): boolean => typeof a === "number" && Math.abs(a - b) <= by;

const develop = async (c: Check, uuid: string): Promise<Json> => obj(first(await call(c.tools, "lr_get_metadata", { uuids: [uuid], raw: true }))["develop"]);
/** The stored keys of `sdk` whose names start with one of `starts`. */
const stored = (d: Json, ...starts: string[]): Json => Object.fromEntries(Object.entries(obj(d["sdk"])).filter(([k]) => starts.some((s) => k.startsWith(s))));

async function spots(c: Check): Promise<void> {
  const { rocks, rocksName } = c.photos;
  const run = (args: Json) => call(c.tools, "lr_spots", { uuid: rocks, ...args });
  await step(c, "lr_spots list on a photo with no spots", async () => {
    const j = await run({ action: "list" });
    return { checks: { "none listed": j["count"] === 0 }, detail: j };
  });
  let listed: Json[] = [];
  for (const again of ["", "The check does not see two Heal spots yet. "]) {
    await c.select(rocks);
    const a = await c.ask(
      `${again}Switch to Lightroom: the photo ${rocksName}, a hill of grey rocks, is open in Develop. Press Q (the Remove tool) and choose Heal at the top of its panel (not Remove, not Clone). ` +
        "Click once on the blue sky at the left and once on the blue sky at the right, so that there are two Heal spots. Press Q again to close the tool. Are both spots there?",
    );
    listed = list((await run({ action: "list" }))["spots"]);
    if (listed.filter((s) => s["type"] === "heal").length === 2 || again !== "") {
      c.answers.push(a);
      break;
    }
  }
  const one = listed[0] ?? {};
  await step(c, "lr_spots list, and the stored spots", async () => {
    const d = await develop(c, rocks);
    const ids = (l: Json[]) => l.map((s) => s["id"]).sort();
    return { checks: { "two Heal spots": same(listed.map((s) => s["type"]), ["heal", "heal"]), "the same two stored": same(ids(list(d["spots"])), ids(listed)) }, detail: { listed, decoded: d["spots"], stored: stored(d, "Re") } };
  });
  await step(c, "lr_spots set_opacity", async () => {
    const wrongId = await run({ action: "set_opacity", index: 1, id: "not-this-one", opacity: 0.5 });
    const j = await run({ action: "set_opacity", index: 1, id: one["id"], opacity: 0.5 });
    const now = list(first(j)["spots"]);
    return { checks: { "another id refused": statuses(wrongId)[0] !== "applied", applied: same(statuses(j), ["applied"]), "half, the other as it was": near(now[0]?.["opacity"], 0.5) && now[1]?.["opacity"] === listed[1]?.["opacity"] }, detail: { wrongId, j } };
  });
  await step(c, "lr_spots delete", async () => {
    const unconfirmed = await run({ action: "delete", index: 1, id: one["id"] });
    const j = await run({ action: "delete", index: 1, id: one["id"], confirm: true });
    const left = list((await run({ action: "list" }))["spots"]);
    return { checks: { "refused without confirm": statuses(unconfirmed)[0] !== "applied", applied: same(statuses(j), ["applied"]), "only the other one left": same(left.map((s) => s["id"]), [listed[1]?.["id"]]) }, detail: { unconfirmed, j, left } };
  });
}

const HILLS: Area = [0.05, 0.2, 0.7, 0.4];
const GRASS: Area = [0.05, 0.8, 0.95, 0.98];

async function lensBlur(c: Check): Promise<void> {
  const uuid = c.photos.hills;
  const set = (args: Json) => call(c.tools, "lr_set_lens_blur", { uuids: [uuid], ...args });
  const start = await develop(c, uuid);
  const white = (d: Json) => ({ white: stored(d, "WhiteBalance"), temperature: obj(d["sdk"])["Temperature"] ?? null });
  const before = await c.render(uuid, "hills-start");
  let snapshot: unknown;
  await step(c, "lr_set_lens_blur on, with every slider and a focus range", async () => {
    const j = await set({ active: true, amount: 90, cat_eye: 20, highlights_boost: 30, focal_range: { near: 0, far: 20 } });
    snapshot = obj(first(j)["snapshot"])["id"];
    const d = await develop(c, uuid);
    const lb = obj(d["lens_blur"]);
    const after = await c.render(uuid, "hills-blur-0-20");
    const kept = async (area: Area) => Math.round((100 * (await detail(after, area))) / (await detail(before, area)));
    return {
      checks: {
        applied: same(statuses(j), ["applied"]),
        "stored as asked": lb["active"] === true && near(lb["amount"], 90) && near(lb["cat_eye"], 20) && near(lb["highlights_boost"], 30) && same(lb["focal_range"], { near: 0, far: 20 }),
        "the picture changed": (await difference(before, after)) > 0.3,
      },
      // Which end of 0-100 is close to the camera: the grass in front, or the hills behind, kept more of its detail.
      // `never_edited` and `edited`: whether the first edit makes Lightroom report the temperature (params\pipeline.ts).
      detail: { j, never_edited: white(start), edited: white(d), stored: stored(d, "LensBlur"), detail_kept_pct: { hills_far: await kept(HILLS), grass_near: await kept(GRASS) } },
    };
  });
  await step(c, "lr_set_lens_blur, each bokeh shape", async () => {
    const seen: Json = {};
    const ok: Record<string, boolean> = {};
    for (const bokeh of ["Ring", "SoapBubble", "Blade", "Anamorphic", "Circle"]) {
      const j = await set({ bokeh });
      ok[bokeh] = ["applied", "unchanged"].includes(String(statuses(j)[0]));
      seen[bokeh] = { answer: j, stored: stored(await develop(c, uuid), "LensBlur") };
    }
    return { checks: ok, detail: seen };
  });
  await step(c, "lr_set_lens_blur off", async () => {
    const j = await set({ active: false });
    const lb = obj((await develop(c, uuid))["lens_blur"]);
    return { checks: { applied: same(statuses(j), ["applied"]), "off, the amount kept": lb["active"] === false && near(lb["amount"], 90) }, detail: j };
  });
  await step(c, "the snapshot puts Lens Blur back", async () => {
    const j = await call(c.tools, "lr_apply_snapshot", { uuid, snapshot_id: snapshot, confirm: true });
    const d = await develop(c, uuid);
    return { checks: { "off as at the start": "lens_blur" in d && obj(d["lens_blur"])["active"] !== true && obj(start["lens_blur"])["active"] !== true, "looks as at the start": (await difference(before, await c.render(uuid, "hills-back"))) < 0.3 }, detail: { j, start: start["lens_blur"], now: d["lens_blur"] } };
  });
}

async function pointColor(c: Check): Promise<void> {
  const uuid = c.photos.hills;
  const edit = (args: Json) => call(c.tools, "lr_edit_point_colors", { uuids: [uuid], ...args });
  const now = async () => list((await develop(c, uuid))["point_colors"]);
  await step(c, "lr_edit_point_colors add, update, delete, clear", async () => {
    const before = await c.render(uuid, "hills-color-start");
    const add = await edit({ action: "add", swatch: { src_hue: 0.1, src_sat: 0.35, src_lum: 0.4, hue_shift: 1, sat_scale: 0.5, range_amount: 1 } });
    const one = await now();
    const shown = await difference(before, await c.render(uuid, "hills-color-added"));
    const update = await edit({ action: "update", index: 1, swatch: { hue_shift: -0.5 } });
    const changed = await now();
    const second = await edit({ action: "add", swatch: { src_hue: 3.5, src_sat: 0.4, src_lum: 0.6 } });
    const two = await now();
    const del = await edit({ action: "delete", index: 1 });
    const left = await now();
    const clear = await edit({ action: "clear" });
    const none = await now();
    return {
      checks: {
        added: same(statuses(add), ["applied"]) && one.length === 1 && near(one[0]?.["hue_shift"], 1, 0.01),
        "the picture changed": shown > 0.2,
        updated: same(statuses(update), ["applied"]) && near(changed[0]?.["hue_shift"], -0.5, 0.01) && near(changed[0]?.["sat_scale"], 0.5, 0.01),
        "a second one added": same(statuses(second), ["applied"]) && two.length === 2,
        "the first deleted": same(statuses(del), ["applied"]) && left.length === 1 && near(left[0]?.["src_hue"], 3.5, 0.02),
        cleared: same(statuses(clear), ["applied"]) && none.length === 0,
      },
      detail: { shown, add, one, update, changed, second, two, del, left, clear, none },
    };
  });
}

async function ranges(c: Check): Promise<void> {
  await step(c, "lr_get_develop_range, a raw and a JPEG", async () => {
    const raw = await call(c.tools, "lr_get_develop_range", { uuid: c.photos.hills });
    const jpeg = await call(c.tools, "lr_get_develop_range", { uuid: c.photos.chart });
    const count = (j: Json) => Object.keys(obj(j["ranges"])).length;
    const exposure = (j: Json) => obj(obj(j["ranges"])["exposure"]);
    return { checks: { "exposure -5 to 5 on both": [raw, jpeg].every((j) => exposure(j)["min"] === -5 && exposure(j)["max"] === 5), "at least 30 sliders on both": count(raw) >= 30 && count(jpeg) >= 30 }, detail: { raw, jpeg } };
  });
}

const straight = (l: Record<Colour, number | null>, colours: Colour[], by = 0.4): boolean => colours.every((k) => l[k] !== null && Math.abs(l[k]) <= by);
const ALL: Colour[] = ["red", "blue", "green", "yellow"];

async function upright(c: Check): Promise<void> {
  const { chart, chartCopy } = c.photos;
  const guides = async (uuid: string, colours: Colour[], area: Area = [0, 0, 1, 1]) => call(c.tools, "lr_set_upright_guides", { uuid, guides: colours.map((k) => inCrop(LINES[k], area)) });
  const start = await leans(await c.render(chart, "chart-start"));
  await step(c, "lr_set_upright_guides, four guides", async () => {
    const j = await guides(chart, ALL);
    const keys = stored(await develop(c, chart), "UprightFour", "UprightTransform", "Perspective");
    const now = await leans(await c.render(chart, "chart-4-guides"));
    return {
      checks: { "the chart's lines leaned": ALL.every((k) => Math.abs(start[k] ?? 0) > 1), set: same(statuses(j), ["set"]), "all four guides read back": [0, 1, 2, 3].every((i) => typeof keys[`UprightFourSegments_${i}`] === "string"), "all four lines straight": straight(now, ALL) },
      detail: { start, now, j, keys },
    };
  });
  await step(c, "lr_set_upright_guides, two guides, then off", async () => {
    const off = async () => call(c.tools, "lr_set_develop_settings", { uuids: [chart], settings: { PerspectiveUpright: 0 } });
    const off1 = await off();
    const flat = await leans(await c.render(chart, "chart-off"));
    const j = await guides(chart, ["red", "blue"]);
    const keys = stored(await develop(c, chart), "UprightFour");
    const now = await leans(await c.render(chart, "chart-2-guides"));
    const off2 = await off();
    return { checks: { "off: the lines lean as at the start": ALL.every((k) => near(flat[k], start[k] ?? NaN, 0.2)), set: same(statuses(j), ["set"]), "the count is 2": keys["UprightFourSegmentsCount"] === 2, "both uprights straight": straight(now, ["red", "blue"]) }, detail: { flat, now, off1, j, keys, off2 } };
  });
  await step(c, "lr_set_upright_guides on a cropped virtual copy", async () => {
    const area: Area = [0.1, 0.1, 0.95, 0.9];
    const crop = await call(c.tools, "lr_set_develop_settings", { uuids: [chartCopy], settings: { CropLeft: area[0], CropTop: area[1], CropRight: area[2], CropBottom: area[3] } });
    const cropped = await leans(await c.render(chartCopy, "chart-crop"));
    const j = await guides(chartCopy, ALL, area);
    const now = await leans(await c.render(chartCopy, "chart-crop-4-guides"));
    return { checks: { cropped: same(statuses(crop), ["set"]), set: same(statuses(j), ["set"]), "all four lines straight": straight(now, ALL) }, detail: { crop, cropped, now, j, crop_after: stored(await develop(c, chartCopy), "Crop") } };
  });
}

const SKY: Area = [0.02, 0.02, 0.98, 0.1];

/** `tool` on `uuids`, called again with what it left for lack of time, as its answer says; the photos of all calls together. */
async function allOf(c: Check, tool: string, uuids: string[], args: Json): Promise<Json> {
  const photos: Json[] = [];
  const calls: Json[] = [];
  for (let left = uuids; left.length > 0 && calls.length < 4; ) {
    const j = await call(c.tools, tool, { ...args, uuids: left });
    calls.push(j);
    photos.push(...list(j["photos"]));
    left = Array.isArray(j["not_yet"]) ? (j["not_yet"] as string[]) : [];
    // Lightroom's first AI mask can outlast one call [inference: it loads its model]; nothing is written to that photo meanwhile.
    if (statuses(j).includes("pending")) await (c.pause?.() ?? new Promise((r) => setTimeout(r, 60_000)));
  }
  return { photos, calls };
}

async function aiMasks(c: Check): Promise<void> {
  const { hills, rocks } = c.photos;
  const both = [hills, rocks];
  const batch = (uuids: string[], kind: string) => allOf(c, "lr_create_mask_batch", uuids, { kind, sliders: { "local.exposure": -2 } });
  await step(c, "lr_create_mask_batch, Sky on two photos", async () => {
    const before = await Promise.all(both.map((u, i) => c.render(u, `sky-before-${i}`).then((r) => brightness(r, SKY))));
    const j = await batch(both, "sky");
    const after = await Promise.all(both.map((u, i) => c.render(u, `sky-after-${i}`).then((r) => brightness(r, SKY))));
    return { checks: { "created on both": statuses(j).length === 2 && statuses(j).every((s) => s === "created" || s === "pending"), "both skies darker": after.every((v, i) => v < (before[i] as number) * 0.8) }, detail: { before, after, j } };
  });
  await step(c, "lr_create_mask_batch, a kind the photo does not have", async () => {
    const count = async () => list(stored(await develop(c, rocks), "MaskGroupBasedCorrections")["MaskGroupBasedCorrections"]).length;
    const tried: Json[] = [];
    // Rocks under a sky with clouds: which of these Lightroom sees in it is its own judgement, so the first it does not find counts.
    for (const kind of ["landscape_water", "landscape_snow", "landscape_architecture"]) {
      const before = await count();
      const j = await batch([rocks], kind);
      tried.push({ kind, status: statuses(j)[0], before, after: await count(), j });
      if (statuses(j)[0] === "nothing_found") break;
    }
    const last = tried.at(-1) ?? {};
    return { checks: { "nothing found": last["status"] === "nothing_found", "taken out again": last["after"] === last["before"] }, detail: tried };
  });
  await step(c, "lr_update_ai_settings on two photos", async () => {
    const j = await allOf(c, "lr_update_ai_settings", both, {});
    return { checks: { "updated or already current": statuses(j).length === 2 && statuses(j).every((s) => s === "updated" || s === "unchanged") }, detail: j };
  });
}

/** On the hills: the rocks are so dark that the mask clips more than the session's guardrail allows, which undoes it. */
async function maskPart(c: Check): Promise<void> {
  const uuid = c.photos.hills;
  const HOLE: Area = [0.45, 0.55, 0.55, 0.65];
  await c.select(uuid);
  const begun = await call(c.tools, "lr_begin_session", { max_passes: 10, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
  const session_id = begun["session_id"];
  const pass = (tool: string, args: Json) => call(c.tools, tool, { session_id, rationale: "develop-panels:check", return_image: "none", ...args });
  const at = async (label: string) => brightness(await c.render(uuid, label), HOLE);
  try {
    let id: unknown;
    await step(c, "lr_edit_mask hides one part, and shows it again", async () => {
      const plain = await at("part-start");
      const made = await pass("lr_create_mask", { kind: "radial", geometry: { left: 0.2, top: 0.3, right: 0.8, bottom: 0.9, feather: 10 }, sliders: { "local.exposure": -3 } });
      id = obj(made["mask"])["id"];
      const cut = await pass("lr_edit_mask", { mask_id: id, combine: { mode: "subtract", kind: "radial", geometry: { left: 0.35, top: 0.45, right: 0.65, bottom: 0.75, feather: 10 } } });
      const hole = await at("part-hole");
      const hide = await pass("lr_edit_mask", { mask_id: id, part: 2, active: false });
      const hidden = await at("part-hidden");
      const table = stored(await develop(c, uuid), "MaskGroupBasedCorrections");
      const show = await pass("lr_edit_mask", { mask_id: id, part: 2, active: true });
      const shown = await at("part-shown");
      const ok = [made, cut, hide, show].every((j) => j["ok"] === true);
      return { checks: { "every pass taken": ok, "the hole is as bright as before": near(hole, plain, plain * 0.1), "hiding the part fills the hole": hidden < plain * 0.7, "showing it opens it again": near(shown, hole, 3) }, detail: { plain, hole, hidden, shown, begun, made, cut, hide, show, table } };
    });
    await step(c, "lr_edit_mask Point Color still works on a mask", async () => {
      const j = await pass("lr_edit_mask", { mask_id: id, point_colors: { action: "add", swatch: { src_hue: 0.5, src_sat: 0.2, src_lum: 0.4, sat_scale: 1 } } });
      return { checks: { "one swatch on the mask": j["ok"] === true && list(obj(j["controller"])["point_colors"]).length === 1, "none on the photo": list((await develop(c, uuid))["point_colors"]).length === 0 }, detail: j };
    });
  } finally {
    await step(c, "lr_end_session revert", async () => {
      const j = await call(c.tools, "lr_end_session", { session_id, outcome: "revert" });
      return { checks: { reverted: j["ok"] === true }, detail: j };
    });
  }
}

async function readOut(c: Check): Promise<void> {
  const { hills, rocks, chart } = c.photos;
  await step(c, "lr_summarize_develop_settings and lr_export_metadata with Develop settings", async () => {
    const set = await Promise.all([[hills, 0.5], [rocks, 1.5]].map(([u, v]) => call(c.tools, "lr_set_develop_settings", { uuids: [u], settings: { Exposure2012: v } })));
    const s = await call(c.tools, "lr_summarize_develop_settings", { uuids: [hills, rocks, chart] });
    const raw = list(s["groups"]).filter((g) => g["pipeline"] === "raw");
    const exposures = raw.flatMap((g) => [obj(obj(g["settings"])["exposure"])["min"], obj(obj(g["settings"])["exposure"])["max"]]);
    const some = await call(c.tools, "lr_export_metadata", { uuids: [hills, rocks], folder: c.outDir, develop: ["exposure", "contrast"] });
    const all = await call(c.tools, "lr_export_metadata", { uuids: [hills], folder: c.outDir, develop: true });
    const read = (j: Json) => list(obj(JSON.parse(readFileSync(String(j["file"]), "utf8")))["photos"]).map((p) => obj(p["develop"]));
    const [chosen, whole] = [read(some), read(all)];
    return {
      checks: {
        "all three read": s["read"] === 3 && s["truncated"] === false,
        "0.5 and 1.5 in the raws' exposure": exposures.includes(0.5) && exposures.includes(1.5),
        "the export has only the two settings": same(chosen.map((d) => obj(d["settings"])["exposure"]), [0.5, 1.5]) && chosen.every((d) => Object.keys(obj(d["settings"])).length === 2 && d["sdk"] === undefined),
        "the whole export has Lightroom's table": Object.keys(obj(whole[0]?.["sdk"])).length > 50,
      },
      detail: { set, s, some, all },
    };
  });
}

/** Spots first: only they need Jim. The mask part before the AI masks, so that its session has only its own mask. */
const GROUPS = { spots, lensBlur, pointColor, ranges, maskPart, upright, aiMasks, readOut };

/** The groups `--skip a,b` names; throws for one there is not. */
export function skipped(argv: readonly string[]): string[] {
  const at = argv.indexOf("--skip");
  const names = at < 0 ? [] : (argv[at + 1] ?? "").split(",");
  const wrong = names.find((n) => !(n in GROUPS));
  if (wrong !== undefined) throw new Error(`--skip takes ${Object.keys(GROUPS).join(", ")}, not "${wrong}". Nothing was written.`);
  return names;
}

/** Every group runs whether the one before worked or not. */
export async function runSteps(c: Check, skip: readonly string[] = []): Promise<void> {
  for (const [name, group] of Object.entries(GROUPS)) {
    if (skip.includes(name)) continue;
    await group(c).catch((err: unknown) => c.steps.push({ step: `${name} stopped`, ok: false, ms: 0, detail: String(err) }));
  }
}
