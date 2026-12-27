// What `npm run develop-write:probe` (develop-write-probe-cli.ts; GitHub issue #394) measures: does lr_set_develop_settings,
// which writes a photo where it is when every value's range is known (`direct`), leave it as the same write through
// Develop does (set_develop_settings without `direct`)? Lightroom checks a write only on the photo open in Develop, so a
// read-back on another one proves storage only [handle: docs\reports\phase8\S10.md run 1 vs run 2]: the photo written
// directly is therefore also opened in Develop, read again and rendered again. Run 1 compared a new raw and a JPEG;
// CASES are what it left open. Apart from the CLI so it is tested.

import path from "node:path";
import { BridgeError } from "../bridge/index.js";
import type { Tools } from "../mcp/index.js";
import { passthrough } from "../mcp/tools-develop.js";
import { cropKeys, differingSettings, type SdkSettings } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { darkSky, lab, sleep, type Deps } from "./batch-probe-lab.js";
import { call, type Json } from "./library-check.js";
import { imageDiff, isSame, NOISE_MEAN, SHOWS_MEAN, type Diff } from "./mask-copy-probe.js";
import { throwawayRefusal } from "./throwaway.js";

export type Rig = Deps & { tools: Tools };
/** What both files are before the write: `opened`: edited in Develop earlier; `open`: the one written directly is the one shown there. */
export type State = "hdr" | "sky" | "opened" | "open";
/** Two files of one picture: `develop` is written through Develop, `direct` by lr_set_develop_settings (`approved`: a dry run, then its proposal). */
export type Pair = { label: string; develop: string; direct: string; settings: Record<string, number | boolean | number[]>; state?: State; approved?: true };
type Compared = { what: string; same: boolean; detail: unknown };
export type Measured = { label: string; invalid: string[]; ms: Record<string, number>; compared: Compared[]; other_keys: string[] };
/** `apart`: the keys the two files differed in before any write. */
type Written = { pair: Pair; m: Measured; sdk: SdkSettings; develop: SdkSettings; apart: string[]; picture: Buffer; noise: Diff };

/** Set on both files first: neither route writes it, so it must stay. */
export const CROP = { CropLeft: 0.1, CropTop: 0.05, CropRight: 0.95, CropBottom: 0.9 };
/** Tone, color, HSL and the point curve, all with a known range, and no white balance: a new raw has none until Lightroom has opened it. */
export const SETTINGS = {
  Exposure2012: 0.5, Contrast2012: 20, Highlights2012: -40, Shadows2012: 30, Vibrance: 20,
  HueAdjustmentOrange: 15, SaturationAdjustmentOrange: 25, LuminanceAdjustmentBlue: -30, ToneCurvePV2012: [0, 0, 64, 50, 192, 205, 255, 255],
};
type Case = Omit<Pair, "develop" | "direct"> & { file: string };
const [RAW, JPEG] = ["20260906-_OZ80005.NEF", "20260907-_OZ80093.jpg"];
export const CASES: readonly Case[] = [
  { label: "new", file: RAW, settings: SETTINGS },
  { label: "hdr", file: RAW, settings: SETTINGS, state: "hdr" },
  { label: "sky", file: RAW, settings: SETTINGS, state: "sky" },
  { label: "mono", file: RAW, settings: { Exposure2012: 0.5, ConvertToGrayscale: true } },
  { label: "opened", file: RAW, settings: { ...SETTINGS, Temperature: 4200, Tint: 12 }, state: "opened", approved: true },
  { label: "open", file: JPEG, settings: { ...SETTINGS, IncrementalTemperature: 20, IncrementalTint: 10 }, state: "open" },
];
/** Lightroom loads the photo after it is selected; the plugin itself waits 0.5 s (DevelopTools.lua SETTLE_SECONDS) [inference: the figure]. */
const SETTLE_MS = 3000;
const timeout = { timeoutMs: WRITE_TIMEOUT_MS };
const TOOL = "lr_set_develop_settings";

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

async function openIn(d: Rig, uuid: string, settleMs: number): Promise<void> {
  await d.client.request("select_photo", { uuid, in_develop: true }, timeout);
  await sleep(settleMs);
  if ((await d.client.request("get_selection", { max: 1 })).photos[0]?.uuid !== uuid) throw new Error("the photo did not stay open in Develop");
}

/** Both files cropped and brought into the pair's state. */
async function prepare(d: Rig, pair: Pair, settleMs: number): Promise<void> {
  const l = lab(d);
  const first = pair.state === "hdr" ? { ...CROP, HDREditMode: 1 } : CROP;
  for (const uuid of [pair.develop, pair.direct]) {
    const r = await d.client.request("apply_settings", { photo_uuid: uuid, settings: first, history_name: "AVG develop write probe crop" }, timeout);
    if (d.map.verifyReadback(first, r.read_back).length > 0) throw new Error(`${pair.label}: Lightroom did not take the crop${pair.state === "hdr" ? " and HDR edit mode" : ""}`);
    if (pair.state === "sky") await darkSky(d, l, uuid, `${pair.label}-${uuid === pair.direct ? "direct" : "develop"}`);
  }
  // `open` ends with the photo to write directly shown in Develop, `opened` with the other one.
  if (pair.state === "opened") for (const uuid of [pair.direct, pair.develop]) await openIn(d, uuid, settleMs);
  if (pair.state === "open") for (const uuid of [pair.develop, pair.direct]) await openIn(d, uuid, settleMs);
}

/** The tool, as an AI app calls it. Throws unless the plugin says it wrote directly: an older one goes through Develop. */
async function writeDirect(d: Rig, pair: Pair): Promise<void> {
  const args = { uuids: [pair.direct], settings: pair.settings };
  const answer = pair.approved
    ? await call(d.tools, TOOL, { proposal_id: (await call(d.tools, TOOL, { ...args, dry_run: true }))["proposal_id"], confirm: true })
    : await call(d.tools, TOOL, args);
  const photo = (answer["photos"] as Json[] | undefined)?.[0];
  if (photo?.["status"] !== "set") throw new Error(`${pair.label}: ${TOOL} did not write: ${JSON.stringify(answer).slice(0, 600)}`);
  if (photo["direct"] !== true) throw new Error("the plugin loaded in Lightroom is older than this check: File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again");
}

/** Both files brought into one state and rendered, then written, one by each route, and rendered again. `m` is filled as it goes. */
async function writeBoth(d: Rig, pair: Pair, m: Measured, settleMs: number): Promise<Written> {
  const l = lab(d);
  await prepare(d, pair, settleMs);
  const before = await l.render(pair.direct, `${pair.label}-before-direct`);
  const noise = await imageDiff(before, await l.render(pair.develop, `${pair.label}-before-develop`));
  if (noise.mean > NOISE_MEAN) m.invalid.push("the two files do not render alike before any write");
  const was = await l.settings(pair.develop);
  const apart = differingSettings(was, await l.settings(pair.direct));

  const open = await d.client.request("get_selection", { max: 1 }).then((s) => s.photos[0]?.uuid, (err: unknown) => {
    if (err instanceof BridgeError && err.code === "no_target_photo") return undefined;
    throw err;
  });
  if ((open === pair.direct) !== (pair.state === "open")) m.invalid.push(`the photo to write directly was ${open === pair.direct ? "" : "not "}the active one in Lightroom`);
  d.say(`  ${pair.label}: written directly`);
  const { sdk } = passthrough(d.map, pair.settings, await l.settings(pair.direct), d.client.hello());
  await timed(m.ms, "direct", () => writeDirect(d, pair));
  const now = await l.settings(pair.direct);
  const direct = await l.render(pair.direct, `${pair.label}-direct`);
  if (((await diffOf(before, direct))?.mean ?? SHOWS_MEAN) < SHOWS_MEAN) m.invalid.push("the settings change the picture too little to compare");

  d.say(`  ${pair.label}: written through Develop (up to a minute)`);
  const same = passthrough(d.map, pair.settings, was, d.client.hello()).sdk;
  const r = await timed(m.ms, "in_develop", () => d.client.request("set_develop_settings", { photo_uuid: pair.develop, settings: same, history_name: "AVG develop write probe", snapshot_name: "AVG develop write probe" }, timeout));
  if (r.status !== "set") throw new Error(`${pair.label}: the write through Develop failed: ${r.reason ?? r.status}`);
  const develop = await l.settings(pair.develop);
  const shown = await l.render(pair.develop, `${pair.label}-in-develop`);
  m.compared.push(values(d, "values and crop stored through Develop", sdk, develop), values(d, "values and crop stored directly", sdk, now), await picture("picture, before that photo is opened in Develop", shown, direct, noise));
  return { pair, m, sdk, develop, apart, picture: shown, noise };
}

/** The photo written directly opened in Develop, where Lightroom checks its values, then read and rendered again. */
async function openInDevelop(d: Rig, w: Written, settleMs: number): Promise<void> {
  const l = lab(d);
  const { direct: uuid, label } = w.pair;
  d.say(`  ${label}: the photo written directly is opened in Develop`);
  await openIn(d, uuid, settleMs);
  const now = await l.settings(uuid);
  w.m.other_keys = differingSettings(w.develop, now).filter((k) => !w.apart.includes(k) && !(k in w.sdk));
  const shown = await l.render(uuid, `${label}-direct-opened`);
  w.m.compared.push(values(d, "values and crop after it was opened in Develop", w.sdk, now), await picture("picture after it was opened in Develop", w.picture, shown, w.noise));
}

/** All pairs written first, so each Develop write starts from the view Lightroom was in, as a user's call does. */
export async function measure(d: Rig, pairs: Pair[], all: Measured[], settleMs = SETTLE_MS): Promise<void> {
  const written: Written[] = [];
  for (const pair of pairs) {
    const m: Measured = { label: pair.label, invalid: [], ms: {}, compared: [], other_keys: [] };
    all.push(m);
    written.push(await writeBoth(d, pair, m, settleMs));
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
    `time      ${m.label}: through Develop ${s(m.ms["in_develop"])}, directly ${s(m.ms["direct"])}`,
  ]);
}
