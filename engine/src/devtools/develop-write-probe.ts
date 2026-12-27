// What `npm run develop-write:probe` (develop-write-probe-cli.ts; GitHub issue #394) measures: are Develop settings written
// by photo_uuid (apply_settings, as lr_sync_series writes) the same as lr_set_develop_settings writes them today, with
// the photo opened in Develop first? Lightroom checks a write only on the photo open in Develop, so a read-back on another
// one proves storage only [handle: docs\reports\phase8\S10.md run 1 vs run 2]: the photo written by uuid is therefore
// also opened in Develop, read again and rendered again. Both routes send the table `passthrough` makes, so the values
// are in range. Apart from the CLI so it is tested.

import path from "node:path";
import { BridgeError } from "../bridge/index.js";
import type { Tools } from "../mcp/index.js";
import { passthrough } from "../mcp/tools-develop.js";
import { cropKeys, differingSettings, type SdkSettings } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { lab, sleep, type Deps } from "./batch-probe-lab.js";
import { call, type Json } from "./library-check.js";
import { imageDiff, isSame, NOISE_MEAN, SHOWS_MEAN, type Diff } from "./mask-copy-probe.js";
import { throwawayRefusal } from "./throwaway.js";

export type Rig = Deps & { tools: Tools };
/** Two files of one picture: `develop` is written by lr_set_develop_settings, `byUuid` by apply_settings. */
export type Pair = { label: string; develop: string; byUuid: string; settings: Record<string, number | number[]> };
type Compared = { what: string; same: boolean; detail: unknown };
export type Measured = { label: string; invalid: string[]; ms: Record<string, number>; compared: Compared[]; other_keys: string[] };
/** `apart`: the keys the two files differed in before any write. */
type Written = { pair: Pair; m: Measured; sdk: SdkSettings; develop: SdkSettings; apart: string[]; picture: Buffer; noise: Diff };

/** Set on both files first: neither route writes it, so it must stay. */
export const CROP = { CropLeft: 0.1, CropTop: 0.05, CropRight: 0.95, CropBottom: 0.9 };
/** Tone, color, HSL, the point curve, and four keys no canonical name holds (params\sdk-passthrough.ts `raw`). */
const SHARED = {
  Exposure2012: 0.5, Contrast2012: 20, Highlights2012: -40, Shadows2012: 30, Vibrance: 20,
  HueAdjustmentOrange: 15, SaturationAdjustmentOrange: 25, LuminanceAdjustmentBlue: -30,
  ToneCurvePV2012: [0, 0, 64, 50, 192, 205, 255, 255],
  ParametricShadows: 15, LensManualDistortionAmount: 10, PerspectiveVertical: -10, DefringePurpleAmount: 3,
};
/** The map adds WhiteBalance "Custom" to each. */
export const RAW_SETTINGS = { ...SHARED, Temperature: 4200, Tint: 12 };
export const JPEG_SETTINGS = { ...SHARED, IncrementalTemperature: 20, IncrementalTint: 10 };
/** Lightroom loads the photo after it is selected; the plugin itself waits 0.5 s (DevelopTools.lua SETTLE_SECONDS) [inference: the figure]. */
const SETTLE_MS = 3000;
const timeout = { timeoutMs: WRITE_TIMEOUT_MS };

async function timed<T>(ms: Record<string, number>, name: string, fn: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const out = await fn();
  ms[name] = Math.round(performance.now() - t0);
  return out;
}

/** null for pictures of two sizes: one route changed the crop, which is a difference and not an error. */
const diffOf = (a: Buffer, b: Buffer): Promise<Diff | null> =>
  imageDiff(a, b).catch((err: unknown) => {
    if (err instanceof Error && err.message.includes("not the same size")) return null;
    throw err;
  });
async function picture(what: string, a: Buffer, b: Buffer, noise: Diff): Promise<Compared> {
  const diff = await diffOf(a, b);
  return { what, same: diff !== null && isSame(diff, noise), detail: diff ?? "the pictures are not the same size" };
}

/** The values written and the crop both photos were given. */
function values(d: Rig, what: string, sdk: SdkSettings, now: SdkSettings): Compared {
  const wrong = d.map.verifyReadback({ ...sdk, ...CROP }, { ...now, ...cropKeys(now) });
  return { what, same: wrong.length === 0, detail: wrong };
}

/** What lr_set_develop_settings would do without Develop: read, check, snapshot, write. */
async function writeByUuid(d: Rig, pair: Pair, ms: Record<string, number>): Promise<{ sdk: SdkSettings; now: SdkSettings }> {
  return timed(ms, "by_uuid", async () => {
    const { sdk } = passthrough(d.map, pair.settings, await lab(d).settings(pair.byUuid), d.client.hello());
    await d.client.request("create_snapshot", { photo_uuid: pair.byUuid, name: "AVG develop write probe" }, timeout);
    const r = await d.client.request("apply_settings", { photo_uuid: pair.byUuid, settings: sdk, history_name: "AVG develop write probe" }, timeout);
    return { sdk, now: r.read_back };
  });
}

/** Both files cropped and rendered, then written, one by each route, and rendered again. `m` is filled as it goes. */
async function writeBoth(d: Rig, pair: Pair, m: Measured): Promise<Written> {
  const l = lab(d);
  for (const uuid of [pair.develop, pair.byUuid]) {
    const r = await d.client.request("apply_settings", { photo_uuid: uuid, settings: CROP, history_name: "AVG develop write probe crop" }, timeout);
    if (d.map.verifyReadback(CROP, r.read_back).length > 0) throw new Error(`${pair.label}: Lightroom did not take the crop`);
  }
  const before = await l.render(pair.byUuid, `${pair.label}-before-uuid`);
  const noise = await imageDiff(before, await l.render(pair.develop, `${pair.label}-before-develop`));
  if (noise.mean > NOISE_MEAN) m.invalid.push("the two files do not render alike before any write");
  const apart = differingSettings(await l.settings(pair.develop), await l.settings(pair.byUuid));

  d.say(`  ${pair.label}: written by uuid`);
  // With nothing selected there is no photo open in Develop either [inference].
  const open = await d.client.request("get_selection", { max: 1 }).then((s) => s.photos[0]?.uuid, (err: unknown) => {
    if (err instanceof BridgeError && err.code === "no_target_photo") return undefined;
    throw err;
  });
  if (open === pair.byUuid) m.invalid.push("the photo to write by uuid was the active one in Lightroom");
  const { sdk, now } = await writeByUuid(d, pair, m.ms);
  const byUuid = await timed(m.ms, "render_by_uuid", () => l.render(pair.byUuid, `${pair.label}-by-uuid`));
  if (((await diffOf(before, byUuid))?.mean ?? SHOWS_MEAN) < SHOWS_MEAN) m.invalid.push("the settings change the picture too little to compare");

  d.say(`  ${pair.label}: written by lr_set_develop_settings, in Develop (up to a minute)`);
  const answer = await timed(m.ms, "in_develop", () => call(d.tools, "lr_set_develop_settings", { uuids: [pair.develop], settings: pair.settings }));
  if ((answer["photos"] as Json[] | undefined)?.[0]?.["status"] !== "set") throw new Error(`${pair.label}: lr_set_develop_settings did not write: ${JSON.stringify(answer).slice(0, 600)}`);
  const develop = await l.settings(pair.develop);
  const shown = await l.render(pair.develop, `${pair.label}-in-develop`);
  m.compared.push(values(d, "values and crop stored by today's route", sdk, develop), values(d, "values and crop stored by uuid", sdk, now), await picture("picture, before that photo is opened in Develop", shown, byUuid, noise));
  return { pair, m, sdk, develop, apart, picture: shown, noise };
}

/** The photo written by uuid opened in Develop, where Lightroom checks its values, then read and rendered again. */
async function openInDevelop(d: Rig, w: Written, settleMs = SETTLE_MS): Promise<void> {
  const l = lab(d);
  const { byUuid: uuid, label } = w.pair;
  d.say(`  ${label}: the photo written by uuid is opened in Develop`);
  await timed(w.m.ms, "open_in_develop", () => d.client.request("select_photo", { uuid, in_develop: true }, timeout));
  await sleep(settleMs);
  const now = await l.settings(uuid);
  w.m.other_keys = differingSettings(w.develop, now).filter((k) => !w.apart.includes(k) && !(k in w.sdk));
  const shown = await l.render(uuid, `${label}-by-uuid-opened`);
  if ((await d.client.request("get_selection", { max: 1 })).photos[0]?.uuid !== uuid) throw new Error(`${label}: the photo did not stay open in Develop`);
  w.m.compared.push(values(d, "values and crop after it was opened in Develop", w.sdk, now), await picture("picture after it was opened in Develop", w.picture, shown, w.noise));
}

/** All pairs written first, so each Develop write starts from the view Lightroom was in, as a user's call does. */
export async function measure(d: Rig, pairs: Pair[], all: Measured[], settleMs?: number): Promise<void> {
  const written: Written[] = [];
  for (const pair of pairs) {
    const m: Measured = { label: pair.label, invalid: [], ms: {}, compared: [], other_keys: [] };
    all.push(m);
    written.push(await writeBoth(d, pair, m));
  }
  for (const w of written) await openInDevelop(d, w, settleMs);
}

export const CATALOG = "D:/LrC-AVG-Checks-16/LrC-AVG-Checks-16.lrcat";

/** Why the probe must not run on the open catalog, or null: only the marked checks catalog, --i-know or not. */
export function catalogRefusal(open: string | undefined): string | null {
  const plain = (p: string): string => path.win32.normalize(p).toLowerCase();
  if (open !== undefined && plain(open) !== plain(CATALOG)) return `the open catalog is ${path.win32.basename(open)}: open ${path.win32.normalize(CATALOG)} (File > Open Catalog), then run this again. Nothing was written.`;
  return throwawayRefusal(open, []);
}

export type Answer = "SAME" | "DIFFERENT" | "FAILED";

/** FAILED: not every comparison of every pair was made on a pair that can be compared, and none that was found a difference. */
export function answerOf(all: Measured[], pairs: number): Answer {
  const valid = all.filter((m) => m.invalid.length === 0);
  if (valid.some((m) => m.compared.some((c) => !c.same))) return "DIFFERENT";
  return valid.length === pairs && valid.every((m) => m.compared.length === 5) ? "SAME" : "FAILED";
}

export function lines(all: Measured[]): string[] {
  const s = (ms: number | undefined): string => (ms === undefined ? "not measured" : `${(ms / 1000).toFixed(1)} s`);
  return all.flatMap((m) => [
    ...m.invalid.map((v) => `NOT MEASURED ${m.label}: ${v}`),
    ...m.compared.map((c) => `${c.same ? "same     " : "DIFFERENT"} ${m.label}: ${c.what}${c.same ? "" : ` ${JSON.stringify(c.detail).slice(0, 300)}`}`),
    ...(m.other_keys.length > 0 ? [`note      ${m.label}: settings nobody wrote that differ (not counted): ${m.other_keys.join(", ")}`] : []),
    `time      ${m.label}: today's route ${s(m.ms["in_develop"])}, by uuid ${s(m.ms["by_uuid"])}`,
  ]);
}
