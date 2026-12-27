// What `npm run batch:probe` (batch-probe.ts, GitHub issue #347) measures, apart from Lightroom so it is tested: where
// a render got darker, whether that is the target's own sky or the source's, what a mask table holds for its AI parts,
// and whether ping still answers while a command runs.

import sharp from "sharp";
import { C, IMAGE, M, RECOMPUTED, WHAT, aiError, components, type Correction } from "../params/mask-table.js";
import { describeError } from "./phase1-check.js";

/** Both renders are read at this size, stretched to fit, so positions compare across photos of any shape. */
export const GRID = 256;
/** A pixel darker by more than this (0-255) was reached by the darkened mask [inference]. */
export const DARKER = 12;
/** A share of fewer pixels than this says nothing [inference]. */
export const FEW = Math.round(GRID * GRID * 0.01);

/** 1 where `after` is darker than `before`. */
export async function footprint(before: Buffer, after: Buffer): Promise<Uint8Array> {
  const [a, b] = await Promise.all([before, after].map((i) => sharp(i).greyscale().resize(GRID, GRID, { fit: "fill" }).raw().toBuffer()));
  return Uint8Array.from(a as Buffer, (v, i) => (v - ((b as Buffer)[i] as number) > DARKER ? 1 : 0));
}

export type Where = "no change" | "the target's sky" | "the source's sky" | "neither" | "the two skies cover the same pixels";
export type Shares = { changed_px: number; own_px: number; own_only_px: number; source_only_px: number; own_share: number; source_only_share: number; own_only_share: number; where: Where };

/**
 * `changed`: the target before and after the write; `own`: the target's own sky darkened by its own Sky mask;
 * `source`: the source photo's. The thresholds are stated in docs\reports\phase11\BATCH-347.md.
 */
export function shares(changed: Uint8Array, own: Uint8Array, source: Uint8Array): Shares {
  const n = { changed: 0, own: 0, ownOnly: 0, sourceOnly: 0, inOwn: 0, inSourceOnly: 0, inOwnOnly: 0, inSource: 0, source: 0 };
  for (const [i, c] of changed.entries()) {
    const [o, s] = [own[i] === 1, source[i] === 1];
    n.changed += c;
    if (s) { n.source += 1; n.inSource += c; }
    if (o) { n.own += 1; n.inOwn += c; }
    if (o && !s) { n.ownOnly += 1; n.inOwnOnly += c; }
    if (s && !o) { n.sourceOnly += 1; n.inSourceOnly += c; }
  }
  const of = (a: number, b: number): number => (b === 0 ? 0 : Math.round((a / b) * 1000) / 1000);
  const [own_share, source_only_share, own_only_share] = [of(n.inOwn, n.own), of(n.inSourceOnly, n.sourceOnly), of(n.inOwnOnly, n.ownOnly)];
  let where: Where = "neither";
  if (n.changed < FEW) where = "no change";
  else if (n.ownOnly < FEW && n.sourceOnly < FEW) where = "the two skies cover the same pixels";
  else if (own_share >= 0.8 && source_only_share <= 0.2) where = "the target's sky";
  else if (of(n.inSource, n.source) >= 0.8 && own_only_share <= 0.2) where = "the source's sky";
  return { changed_px: n.changed, own_px: n.own, own_only_px: n.ownOnly, source_only_px: n.sourceOnly, own_share, source_only_share, own_only_share, where };
}

export type AiPart = { mask: string; fields: Record<string, unknown> };

/** Each AI part of the table, by its mask's name, with the fields Lightroom computes (RECOMPUTED) and its ErrorReason. */
export function aiParts(entries: readonly Correction[]): AiPart[] {
  return entries.flatMap((e) =>
    components(e)
      .filter((c) => c[M.what] === WHAT.image)
      .map((c) => ({ mask: String(e[C.name]), fields: Object.fromEntries([...RECOMPUTED, IMAGE.errorReason].filter((k) => k in c).map((k) => [k, c[k]])) })),
  );
}

/** Nothing is left to wait for: each part has its digest, or an ErrorReason. */
export const settled = (parts: readonly AiPart[]): boolean => parts.every((p) => Boolean(p.fields[IMAGE.digest]) || aiError(p.fields) !== null);

/** A ping slower than this is late [inference]: the client waits past a ping's timeout while the plugin is silent, so a blocked bridge does not fail it. */
export const LATE_MS = 5000;

/** `max_ms`: the slowest ping, so the longest the plugin was silent. */
export type Pings = { sent: number; failed: number; late: number; max_ms: number };
export type Pinged<T> = { value?: T; error?: string; ms: number; pings: Pings };

/** `run`, with a ping every `everyMs` while it is under way, one at a time. A failed `run` is answered, not thrown. */
export async function withPings<T>(ping: () => Promise<unknown>, run: () => Promise<T>, everyMs = 500, lateMs = LATE_MS): Promise<Pinged<T>> {
  const pings: Pings = { sent: 0, failed: 0, late: 0, max_ms: 0 };
  let over = false;
  let wake = (): void => {};
  const loop = (async (): Promise<void> => {
    while (!over) {
      const t = performance.now();
      pings.sent += 1;
      await ping().catch(() => { pings.failed += 1; });
      const took = Math.round(performance.now() - t);
      if (took > lateMs) pings.late += 1;
      pings.max_ms = Math.max(pings.max_ms, took);
      if (!over) await new Promise<void>((resolve) => { const timer = setTimeout(resolve, everyMs); wake = () => { clearTimeout(timer); resolve(); }; });
    }
  })();
  const started = performance.now();
  const out = await run().then(
    (value) => ({ value }),
    (err: unknown) => ({ error: describeError(err) }),
  );
  const ms = Math.round(performance.now() - started);
  over = true;
  wake();
  await loop;
  return { ...out, ms, pings };
}
