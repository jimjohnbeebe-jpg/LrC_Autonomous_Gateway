// `npm run smallitems:check` (GitHub issues #357, #362, #368) in Lightroom: a preset at 50, 100 and 150 percent, the
// Develop History setting with an edit and its revert, and "make these look like that one" (lr_help item 11). The steps;
// the command line is smallitems-check-cli.ts. Nothing is asked. Report: docs\reports\phase11\SMALL-ITEMS-357.md.

import type { BridgeClient } from "../bridge/index.js";
import type { Tools } from "../mcp/index.js";
import type { ParamMap } from "../params/index.js";
import { call, step, type Json, type Step } from "./library-check.js";

export type Deps = { client: BridgeClient; map: ParamMap; tools: Tools; stamp: string; say: (l: string) => void; steps: Step[] };
/** `raw`: the photo written to and the reference; `others`: three more raws; `jpeg`: a rendered photo. */
export type Photos = { raw: string; others: string[]; jpeg: string };
/** lr_help item 11's parameter_mask. */
export const LOOK_GROUPS = ["basic_tone", "tone_curve", "hsl", "grading", "effects", "bw", "calibration", "camera_profile"];
const AMOUNTS = [50, 100, 150];
/** Presets of Lightroom's own tried besides the checkpoint, each from another folder. */
const OWN_PRESETS = 3;
export const PLAIN_SLIDER = /^(contrast|highlights|shadows|clarity|vibrance|saturation|dehaze)$/;
const KEPT = /^(temperature|tint|lens\.|sharpening\.|noise\.)/;

type Applied = { snapshot: { id: string }; before: Json; after: Json; amount?: { effect: string } };
const applied = (j: Json): Applied | undefined => (j["applied"] as Applied[] | undefined)?.[0];
type Read = { settings: Json; sdk: Json };
/** Straight from the bridge: a photo that cannot be read throws, so no comparison passes on nothing. */
const settingsOf = async (d: Deps, uuid: string): Promise<Read> => {
  const sdk = (await d.client.request("get_settings", { photo_uuid: uuid })).settings;
  return { settings: d.map.fromSdk(sdk).settings, sdk };
};
/** The reference as lr_help item 11 reads it. */
async function lookOf(tools: Tools, uuid: string): Promise<Json> {
  const j = await call(tools, "lr_get_metadata", { uuids: [uuid], raw: true });
  const settings = ((j["photos"] as Json[] | undefined)?.[0]?.["develop"] as Json | undefined)?.["settings"];
  if (!settings) throw new Error(`lr_get_metadata gave no settings: ${JSON.stringify(j).slice(0, 300)}`);
  return settings as Json;
}
const pick = (o: Json, want: (k: string) => boolean): string => JSON.stringify(Object.entries(o).filter(([k]) => want(k)).sort());

/** Lightroom presets that move at least two plain sliders and carry no mask, one a folder. */
export async function choosePresets(tools: Tools): Promise<Array<{ uuid: string; name: string }>> {
  const folders = ((await call(tools, "lr_list_presets", { scope: "lightroom", limit: 500 }))["folders"] as Array<{ presets: Array<{ uuid: string; name: string }> }> | undefined) ?? [];
  const out: Array<{ uuid: string; name: string }> = [];
  for (const p of folders.flatMap((f) => f.presets.slice(0, 1))) { // the first of each folder
    if (out.length === OWN_PRESETS) break;
    const got = await call(tools, "lr_get_preset", { preset_uuid: p.uuid });
    const moves = Object.entries((got["settings"] as Json | undefined) ?? {}).filter(([k, v]) => PLAIN_SLIDER.test(k) && typeof v === "number" && Math.abs(v) >= 5);
    if (moves.length < 2 || ((got["masks"] as number | undefined) ?? 0) > 0) continue;
    out.push({ uuid: p.uuid, name: p.name });
  }
  return out;
}

export async function runSmallItems(d: Deps, p: Photos): Promise<void> {
  const { client, tools } = d;
  const log = { tools, say: d.say, steps: d.steps };

  await step(log, "presets at 50, 100 and 150 percent", async () => {
    const made = await call(tools, "lr_create_checkpoint", { name: `AVG amount check ${d.stamp.slice(5, 19)}`, settings: { contrast: 40, vibrance: 30, shadows: -20 } });
    const own = (made["checkpoint"] ?? {}) as { uuid?: string; name?: string };
    const presets = [...(own.uuid ? [{ uuid: own.uuid, name: String(own.name) }] : []), ...(await choosePresets(tools))];
    const checks: Record<string, boolean> = { "the checkpoint was made": own.uuid !== undefined, "a preset of Lightroom's own was found": presets.length > 1 };
    const seen: Json[] = [];
    for (const preset of presets) {
      for (const amount of [undefined, ...AMOUNTS]) {
        const j = await call(tools, "lr_apply_preset", { preset_uuid: preset.uuid, uuids: [p.raw], ...(amount === undefined ? {} : { amount }) });
        const a = applied(j);
        seen.push({ preset: preset.name, amount: amount ?? "left out", effect: a?.amount?.effect, note: j["amount_note"], before: a?.before, after: a?.after, ...(a ? {} : { answer: j }) });
        checks[`${preset.name} at ${amount ?? "no amount"} was applied`] = a !== undefined;
        if (a) await client.request("apply_snapshot", { photo_uuid: p.raw, snapshot_id: a.snapshot.id }, { timeoutMs: 60_000 });
      }
      const [none, , full] = seen.slice(-4);
      checks[`${preset.name}: 100 is the same as no amount`] = JSON.stringify(none?.["after"]) === JSON.stringify(full?.["after"]);
    }
    checks["at least one preset was scaled at 50 and at 150"] = presets.some((x) => [50, 150].every((n) => seen.some((s) => s["preset"] === x.name && s["amount"] === n && s["effect"] === "scaled")));
    return { checks, detail: seen };
  });

  await step(log, "the Develop History setting, an edit and its revert", async () => {
    const info = await call(tools, "lr_get_catalog_info", {});
    const on = info["develop_history_recording"];
    await client.request("select_photo", { uuid: p.raw, in_develop: true }, { timeoutMs: 60_000 });
    const before = pick((await settingsOf(d, p.raw)).settings, () => true);
    const begun = await call(tools, "lr_begin_session", { max_passes: 2, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const id = String(begun["session_id"] ?? "");
    const stepped = await call(tools, "lr_step", { session_id: id, rationale: "smallitems:check", return_image: "none", settings: { contrast: 25 } });
    const during = (await settingsOf(d, p.raw)).settings["contrast"];
    const ended = await call(tools, "lr_end_session", { session_id: id, outcome: "revert" });
    d.say(`  Develop History recording: ${on === true ? "on" : on === false ? "OFF" : "Lightroom cannot say"}`);
    return {
      checks: { "Lightroom says on or off": typeof on === "boolean", "the session warns exactly when it is off": (begun["history_note"] !== undefined) === (on === false), "the edit ran": stepped["code"] === undefined && during === 25, "the revert put the photo back": pick((await settingsOf(d, p.raw)).settings, () => true) === before },
      detail: { recording: on, history_note: begun["history_note"], stepped, ended },
    };
  });

  await step(log, "make these look like that one: three raws and a JPEG", async () => {
    const set = await call(tools, "lr_sync_series", { source: { settings: { contrast: 35, vibrance: 25, "grading.shadows.hue": 220, "grading.shadows.sat": 20, temperature: 7500, "sharpening.amount": 90 } }, targets: { uuids: [p.raw] }, adaptive_exposure: false, return_image: "none" });
    const look = await lookOf(tools, p.raw);
    const uuids = [...p.others, p.jpeg];
    const before = await Promise.all(uuids.map((u) => settingsOf(d, u)));
    const j = await call(tools, "lr_sync_series", { source: { settings: look }, targets: { uuids }, parameter_mask: LOOK_GROUPS, adaptive_exposure: false, return_image: "none" });
    const after = await Promise.all(uuids.map((u) => settingsOf(d, u)));
    const own = (s: Read): string => pick(s.settings, (k) => KEPT.test(k)) + pick(s.sdk, (k) => /^Crop|^MaskGroup/.test(k));
    const jpeg = (j["targets"] as Json[] | undefined)?.find((t) => t["uuid"] === p.jpeg);
    return {
      checks: {
        "the reference was set": set["applied"] === 1,
        "all four were written": j["applied"] === 4,
        "each has the look": after.every((a) => a.settings["contrast"] === 35 && a.settings["vibrance"] === 25 && a.settings["grading.shadows.sat"] === 20),
        "white balance, lens, detail, crop and masks are each photo's own": after.every((a, i) => own(a) === own(before[i] as Read)),
        "the JPEG names what it could not take": ((jpeg?.["not_transferable"] as unknown[] | undefined) ?? []).length > 0,
      },
      detail: { set, answer: j },
    };
  });
}
