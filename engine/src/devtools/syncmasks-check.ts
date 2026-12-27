// `npm run syncmasks:check` (GitHub issues #274, #347): lr_sync_series `masks` in Lightroom. The steps; the command line
// (syncmasks-check-cli.ts) imports the raws and connects. Nothing is asked: mask tables are read back and the darkened
// sky is measured in renders, as batch:probe does. Report: docs\reports\phase11\SYNC-MASKS-274.md.

import type { Tools } from "../mcp/index.js";
import { WHAT, C, IMAGE, M, components, type Correction } from "../params/mask-table.js";
import { newCorrection } from "../params/mask-ops.js";
import { correctionIds, maskAnswers, tableSettings } from "../params/index.js";
import { DARK, darkSky, lab, sleep, sourceMasks, type Deps } from "./batch-probe-lab.js";
import { footprint, shares } from "./batch-probe-measure.js";
import { call, step, type Json, type Step } from "./library-check.js";

/** `a`: the source; `b`, `c`: other pictures with sky. In batch:probe's run 2 Lightroom found no subject on `c`. */
export type Photos = { a: string; b: string; c: string };
const PLACED = { linear: "AVG linear", luminance: "AVG luminance", vegetation: "AVG vegetation" };
const COMPUTE_MS = 60_000;

const digests = (t: readonly Correction[]): unknown[] => t.flatMap(components).filter((m) => m[M.what] === WHAT.image).map((m) => m[IMAGE.digest]);
const names = (t: readonly Correction[]): string[] => t.map((e) => String(e[C.name]));
type Target = { uuid?: string; masks?: { copied: string[]; not_made: Array<{ name: string; reason: string }> }; snapshot?: { id?: string } };

export async function runSyncMasks(d: Deps, tools: Tools, p: Photos, steps: Step[]): Promise<void> {
  const l = lab(d);
  const log = { tools, say: d.say, steps };
  const sync = (uuids: string[], extra: Json): Promise<Json> => call(tools, "lr_sync_series", { source: { session_id: session }, targets: { uuids }, adaptive_exposure: false, return_image: "none", ...extra });
  const target = (j: Json, uuid: string): Target => ((j["targets"] as Target[] | undefined) ?? []).find((t) => t.uuid === uuid) ?? {};
  let session = "";
  let synced: Json = {};
  let source: Correction[] = [];
  let skyA: Uint8Array = new Uint8Array();

  await step(log, "the source photo: a dark sky, a subject, a gradient, a luminance range and vegetation, then a session", async () => {
    skyA = (await sourceMasks(d, l, p.a)).footprint;
    let table = await l.table(p.a);
    table = [...table, newCorrection("linear", PLACED.linear, { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.9 } }, null, {}, table)];
    table = [...table, newCorrection("luminance", PLACED.luminance, { lum_range: [0.6, 0.7, 1, 1] }, null, {}, table)];
    table = [...table, newCorrection("landscape_vegetation", PLACED.vegetation, {}, null, {}, table)];
    await l.apply(p.a, tableSettings(table, false));
    await d.client.request("update_ai_settings", { photo_uuid: p.a }, { timeoutMs: COMPUTE_MS });
    const t0 = performance.now();
    do {
      source = await l.table(p.a);
      if (maskAnswers(source).every((m) => m.state !== "waiting")) break;
      await sleep(1000);
    } while (performance.now() - t0 < COMPUTE_MS);
    await d.client.request("select_photo", { uuid: p.a, in_develop: true }, { timeoutMs: 60_000 });
    // The clipping limits are not under test: a -3 EV sky could trip them.
    const begun = await call(tools, "lr_begin_session", { max_passes: 2, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    session = String(begun["session_id"] ?? "");
    const stepped = await call(tools, "lr_step", { session_id: session, rationale: "syncmasks:check", return_image: "none", settings: { contrast: 15 } });
    const ended = await call(tools, "lr_end_session", { session_id: session, outcome: "accept" });
    return {
      checks: { "five masks on the source": source.length === 5, "the sky was computed": maskAnswers(source).find((m) => m.name === DARK)?.state === "made", "the session was accepted": session !== "" && stepped["code"] === undefined && ended["code"] === undefined },
      detail: { answers: maskAnswers(source), begun, stepped, ended },
    };
  });

  await step(log, "masks only onto photo B: its own sky is masked", async () => {
    const own = (await darkSky(d, l, await l.copy(p.b, "AVG own sky"), "B-own")).footprint;
    const before = await l.render(p.b, "B-before");
    const was = (await l.settings(p.b))["Contrast2012"];
    const j = (synced = await sync([p.b], { parameter_mask: [], masks: "copy" }));
    const table = await l.table(p.b);
    const seen = target(j, p.b).masks;
    const where = shares(await footprint(before, await l.render(p.b, "B-after")), own, skyA);
    const [mine, theirs] = [digests(table), digests(source)];
    return {
      checks: {
        "the sky, the gradient and the luminance range were copied": [DARK, PLACED.linear, PLACED.luminance].every((n) => seen?.copied.includes(n)),
        "every mask is answered for: copied, or not made": (seen?.copied.length ?? 0) + (seen?.not_made.length ?? 0) === source.filter((_, i) => maskAnswers(source)[i]?.state === "made").length,
        "the photo holds the copied masks and no other": seen !== undefined && names(table).sort().join() === [...seen.copied].sort().join(),
        "no AI result of the source photo": mine.length > 0 && mine.every((x) => x !== undefined && !theirs.includes(x)),
        "the target's own sky darkened": where.where === "the target's sky",
        "contrast untouched": (await l.settings(p.b))["Contrast2012"] === was,
      },
      detail: { answer: j, where, digests: { mine, theirs } },
    };
  });

  await step(log, "the snapshot AVG pre-sync takes the masks off again", async () => {
    const id = target(synced, p.b).snapshot?.id;
    const applied = id ? await d.client.request("apply_snapshot", { photo_uuid: p.b, snapshot_id: id }, { timeoutMs: 60_000 }).catch((err: unknown) => String(err)) : "no snapshot";
    const left = await l.table(p.b);
    return { checks: { "no mask is left": id !== undefined && left.length === 0 }, detail: { applied, left: names(left) } };
  });

  await step(log, "photo C has a mask of its own: skipped, then replaced, with the settings", async () => {
    await l.addEntry(p.c, "linear", "AVG own");
    const own = correctionIds(await l.table(p.c));
    const skipped = await sync([p.c], { masks: "copy" });
    const kept = correctionIds(await l.table(p.c));
    const j = await sync([p.c], { masks: "replace" });
    const table = await l.table(p.c);
    const seen = target(j, p.c).masks;
    return {
      checks: {
        "skipped with HAS_MASKS": (skipped["skipped"] as Json[] | undefined)?.[0]?.["code"] === "HAS_MASKS" || (skipped["details"] !== undefined && JSON.stringify(skipped["details"]).includes("HAS_MASKS")),
        "its own mask stayed": own.length === 1 && kept.join() === own.join(),
        "replaced: only copied masks": seen !== undefined && !names(table).includes("AVG own") && names(table).sort().join() === [...seen.copied].sort().join(),
        "every mask left on it has a result": maskAnswers(table).every((m) => m.state === "made"),
        "the contrast came along": (await l.settings(p.c))["Contrast2012"] === (await l.settings(p.a))["Contrast2012"],
      },
      detail: { skipped, answer: j, table: names(table) },
    };
  });
}
