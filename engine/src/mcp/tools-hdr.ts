// lr_set_hdr (GitHub issue #360): Lightroom's HDR editing on or off, its limit, and the seven sliders of the SDR version, the one
// an ordinary screen, a JPEG and this engine's previews show (params\hdr.ts: names, ranges and what was measured). The
// stored settings are written, as lr_set_develop_settings does: a snapshot first, every value read back, and a photo that did not
// take them put back. `match_sdr` then makes the SDR version look like the edit without HDR: that picture is rendered,
// and five SDR sliders are moved, rendered and corrected until the two are close (metrics\look-match.ts). What each slider
// does to a picture in Lightroom is [unverified], so the search measures it on the photo.

import { LookSearch, labGrid, type Lab } from "../metrics/index.js";
import { HDR_MODE_KEY, SDR_SLIDERS, differingSettings, hdrOf, hdrWrites, type HdrRequest, type HdrState, type ParamMap, type SdkSettings, type SdrSlider } from "../params/index.js";
import { contactSheet, type RenderedPreview } from "../preview/index.js";
import { HDR_NOTE } from "../session/index.js";
import { callCancelled } from "./call-context.js";
import { toToolError } from "./errors.js";
import { putBackUnless } from "./tools-develop-panels.js";
import { DECISIONS_PLUGIN, developTool, realBudget, timeout, type Answer } from "./tools-develop.js";
import type { Budget } from "./tools-files.js";
import { PREVIEW_QUALITY, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SetHdrArgs = { uuids: string[]; match_sdr?: boolean | undefined; max_renders: number } & HdrRequest;

/** Clarity changes detail, which the search does not see, and what Blend does is not documented: both stay the user's. */
const TUNED: readonly SdrSlider[] = ["brightness", "contrast", "highlights", "shadows", "whites"];
const CURVES = ["master", "red", "green", "blue"];
const LONG_EDGE = 800;
const SHEET_LONG_EDGE = 1600;
/** Mean CIEDE2000 difference that counts as the same look, about what an eye can just see [inference]. */
const SAME_LOOK = 1;
/** No new render after this, so that the call ends before its deadline (deadline.ts, 50 s) [inference: a render and a write take 2-4 s]. */
const MATCH_MS = 36_000;

/** The writes on one photo: the first takes the snapshot, every one is read back and checked. */
class Writer {
  last: Answer | null = null;
  private readonly ctx: ToolContext;
  private readonly uuid: string;
  private readonly name: string;
  constructor(ctx: ToolContext, uuid: string, name: string) {
    this.ctx = ctx;
    this.uuid = uuid;
    this.name = name;
  }
  async write(settings: SdkSettings): Promise<void> {
    const { client, map } = this.ctx.deps;
    const history_name = `AVG HDR ${this.name.slice(-6)}`;
    if (this.last?.snapshot) {
      const { read_back } = await client.request("apply_settings", { photo_uuid: this.uuid, settings, history_name }, timeout);
      this.last = { ...this.last, read_back };
    } else {
      this.last = await client.request("set_develop_settings", { photo_uuid: this.uuid, settings, history_name, snapshot_name: this.name, direct: true }, timeout);
      if (this.last.status !== "set") throw new Error(this.last.reason ?? "Lightroom did not make the change");
    }
    const wrong = map.verifyReadback(settings, this.last.read_back).map((m) => m.sdk_key);
    if (wrong.length > 0) throw new Error(`Lightroom did not take ${wrong.join(", ")} as written${wrong.includes(HDR_MODE_KEY) ? ": it may not support HDR for this photo" : ""}`);
  }
}

type Shot = { label: string; preview: RenderedPreview };
type Match = { json: Record<string, unknown>; shots: Shot[] };

const slidersOf = (values: readonly number[]) => Object.fromEntries(TUNED.map((n, i) => [n, values[i]!]));
const round = (v: number): number => Math.round(v * 10) / 10;

/** Tunes the five sliders on a photo whose HDR is on now, against `reference`; the best values are the ones left on the photo. */
async function matchSdr(ctx: ToolContext, writer: Writer, uuid: string, reference: RenderedPreview, started: number, budget: Budget, maxRenders: number): Promise<Match> {
  const render = () => ctx.deps.previews.render({ longEdge: LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
  const target: Lab[] = await labGrid(reference.jpeg);
  const first = await render();
  const sdr = hdrOf(writer.last?.read_back ?? {})?.sdr;
  const search = new LookSearch(target, await labGrid(first.jpeg), TUNED.map((n) => sdr?.[n] ?? 0));
  const start = search.best;
  let [best, at, renders, stopped] = [first, start.values, 2, ""];
  const put = async (values: number[]) => {
    await writer.write(Object.fromEntries(TUNED.map((n, i) => [SDR_SLIDERS[n].sdkKey, values[i]!])));
    at = values;
  };
  while (stopped === "") {
    const values = search.best.difference <= SAME_LOOK ? null : search.next();
    if (search.best.difference <= SAME_LOOK) stopped = "matched";
    else if (values === null || search.stalled >= 2) stopped = "more changes did not bring it closer";
    else if (renders >= maxRenders) stopped = `the limit of ${maxRenders} renders was reached`;
    else if (budget.now() - started > MATCH_MS) stopped = "the time for one call was up; call again with match_sdr to go on from here";
    else if (callCancelled()) stopped = "the call was cancelled";
    else {
      await put(values);
      const now = await render();
      renders++;
      search.measured(values, await labGrid(now.jpeg));
      if (search.best.values.join() === values.join()) best = now;
    }
  }
  if (at.join() !== search.best.values.join()) await put(search.best.values);
  return {
    json: { difference: { before: round(start.difference), after: round(search.best.difference) }, sdr: slidersOf(search.best.values), renders, stopped },
    shots: [{ label: "without HDR", preview: reference }, { label: "HDR on, SDR version as it was", preview: first }, { label: "SDR version tuned", preview: best }],
  };
}

/** The HDR point curves of `before` that the switch off and on did not bring back: Lightroom drops them with HDR and starts anew from the ordinary curves. */
function lostCurves(map: ParamMap, before: SdkSettings, now: SdkSettings): SdkSettings {
  const keys = CURVES.map((c) => map.sdkKey(`tone_curve.${c}`, "raw", true) as string);
  const differ = new Set(differingSettings(before, now));
  return Object.fromEntries(keys.filter((k) => differ.has(k) && before[k] !== undefined).map((k) => [k, before[k]]));
}

const allSettings = (s: SdkSettings): unknown => s;
/** SDR values that stay stored, and do nothing, while HDR is off. */
const kept = (now: HdrState | null) => Object.entries(now?.sdr ?? {}).filter(([, v]) => v !== null && v !== 0).map(([n]) => n);

export async function setHdr(ctx: ToolContext, args: SetHdrArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const { uuids, match_sdr, max_renders, ...ask } = args;
  let shots: Shot[] = [];
  const out = await developTool(ctx, "lr_set_hdr", args, uuids, "pre-hdr", budget, async (uuid, before, name) => {
    ctx.deps.map.fromSdk(before); // refuses a process version or a photo the map does not read, before anything is sent
    const had = hdrOf(before);
    const nothing = (status: string, reason?: string): Answer => ({ uuid, status, ...(reason ? { reason } : {}), read_back: before, ms: 0, hdr: { before: had, after: had } });
    if (had === null) return nothing("skipped", "This photo's settings have no HDR switch, so Lightroom offers no HDR editing for it.");
    const on = ask.active ?? had.active;
    const values = hdrWrites(ask);
    if (!on && (match_sdr || Object.keys(values).length > 0)) return nothing("skipped", "HDR is off on this photo, so the limit and the SDR sliders would do nothing. Call again with active: true.");
    const wanted = Object.fromEntries(Object.entries(values).filter(([k, v]) => before[k] !== v));
    if (!match_sdr && on === had.active && Object.keys(wanted).length === 0) return nothing("unchanged");

    const started = budget.now();
    const writer = new Writer(ctx, uuid, name);
    let match: Match | null = null;
    try {
      let reference: RenderedPreview | null = null;
      if (match_sdr) {
        if (had.active) await writer.write({ [HDR_MODE_KEY]: 0 }); // the picture without HDR, for a moment
        reference = await ctx.deps.previews.render({ longEdge: LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
      }
      // The switch by itself, before the values: they were measured with HDR on.
      if (on !== had.active || reference) await writer.write({ [HDR_MODE_KEY]: on ? 1 : 0 });
      const curves = had.active && reference ? lostCurves(ctx.deps.map, before, writer.last?.read_back ?? {}) : {};
      if (Object.keys(curves).length > 0) await writer.write(curves);
      if (Object.keys(wanted).length > 0) await writer.write(wanted);
      if (reference) match = await matchSdr(ctx, writer, uuid, reference, started, budget, max_renders);
    } catch (err) {
      if (!writer.last?.snapshot) throw err; // nothing was written
      const back = await putBackUnless(ctx, before, allSettings, { ...writer.last, status: "failed", reason: toToolError(err).message }, null);
      return { ...back, hdr: { before: had, after: hdrOf(back.read_back) } };
    }
    const last = writer.last as Answer;
    if (match) shots = match.shots;
    const after = hdrOf(last.read_back);
    const asked = new Set([HDR_MODE_KEY, ...Object.keys(values), ...(match ? TUNED.map((n) => SDR_SLIDERS[n].sdkKey) : [])]);
    const stay = on ? [] : kept(after);
    return {
      ...last,
      status: "applied",
      ...(match ? { match: match.json } : {}),
      also_moved: differingSettings(before, last.read_back).filter((k) => !asked.has(k)),
      ...(on ? { note: HDR_NOTE } : stay.length > 0 ? { note: `The SDR sliders ${stay.join(", ")} keep their values and do nothing while HDR is off.` } : {}),
      hdr: { before: had, after },
      decoded: { hdr: { before: had, after } },
    };
  }, { plugin: DECISIONS_PLUGIN, why: "it has the set_develop_settings command" });
  if (shots.length === 0) return out;
  const sheet = await contactSheet(shots.map(({ label, preview }) => ({ label, image: preview.jpeg })), { longEdge: SHEET_LONG_EDGE, quality: PREVIEW_QUALITY });
  return { ...out, image: sheet.jpeg };
}
