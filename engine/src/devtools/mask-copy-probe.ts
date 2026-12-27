// What `npm run mask-copy:probe` (mask-copy-probe-cli.ts; GitHub issue #324, suggested fix 7) measures: does a virtual
// copy of a photo with an AI mask render as the photo itself does, untouched and with the same settings written to both?
// lr_compare_edits refused such photos until this answered SAME (docs\reports\phase11\MASK-COPY-324.md). What counts is
// the picture; how the mask's stored data differs is recorded beside it. Apart from the CLI so it is tested.

import sharp from "sharp";

/** Difference of two images in levels of 0-255, over all pixels and channels. `p999`: 99.9% of the values differ by no more. */
export type Diff = { mean: number; p999: number; max: number };
export type Settings = Record<string, number>;
/** What the measurement does in Lightroom, on photos named by uuid. `mask`: the photo's mask table as stored. */
export type Lab = {
  render: (uuid: string, name: string) => Promise<Buffer>;
  apply: (uuid: string, settings: Settings) => Promise<void>;
  addMask: (uuid: string) => Promise<string>;
  copy: (uuid: string, name: string) => Promise<string>;
  mask: (uuid: string) => Promise<unknown>;
};
export type Compared = { what: string; same: boolean; diff: Diff; mask_fields_that_differ: string[] };
export type Measured = { kind: string; mask_shows: Diff; noise: Diff; valid: string[]; compared: Compared[] };

/** The two versions written to the photo and to its copies, as lr_compare_edits' variants are. */
export const VERSIONS: ReadonlyArray<{ name: string; settings: Settings }> = [
  { name: "brighter", settings: { exposure: 1, contrast: 0 } },
  { name: "darker, more contrast", settings: { exposure: -1, contrast: 40 } },
];
/** The mask must change the picture by this much, or a lost mask would not be seen [inference]. */
export const SHOWS_MEAN = 3;
/** How far a copy may be from the photo beyond two renders of the photo itself [inference: under what is seen side by side]. */
export const LIMIT = { mean: 0.3, p999: 4 };
/** Two renders of one photo that differ more than this say nothing about a copy [inference]. */
export const NOISE_MEAN = 0.3;

export async function imageDiff(a: Buffer, b: Buffer): Promise<Diff> {
  const [x, y] = await Promise.all([a, b].map((i) => sharp(i).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (!x || !y || x.info.width !== y.info.width || x.info.height !== y.info.height || x.info.channels !== y.info.channels) throw new Error("the two images are not the same size");
  const counts = new Array<number>(256).fill(0);
  let sum = 0;
  for (const [i, v] of x.data.entries()) {
    const d = Math.abs(v - (y.data[i] as number));
    counts[d] = (counts[d] as number) + 1;
    sum += d;
  }
  const n = x.data.length;
  let seen = 0;
  const p999 = counts.findIndex((c) => (seen += c) >= n * 0.999);
  return { mean: Math.round((sum / n) * 1000) / 1000, p999, max: counts.findLastIndex((c) => c > 0) };
}

export const isSame = (d: Diff, noise: Diff): boolean => d.mean <= noise.mean + LIMIT.mean && d.p999 <= noise.p999 + LIMIT.p999;

/** The names of the fields whose values differ between two stored mask tables, wherever they are in it. */
export function differingFields(a: unknown, b: unknown, name = "table"): string[] {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return Object.is(a, b) ? [] : [name];
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const list = Array.isArray(a);
  const found = [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => differingFields(x[k], y[k], list ? name : k));
  return [...new Set(found)].sort();
}

/** One photo of the probe's own, from before its mask to the last render of its copies. The photo is changed as well. */
export async function measure(lab: Lab, uuid: string, label: string): Promise<Measured> {
  const bare = await lab.render(uuid, `${label}-no-mask`);
  const kind = await lab.addMask(uuid);
  const photo = await lab.render(uuid, `${label}-photo`);
  const noise = await imageDiff(photo, await lab.render(uuid, `${label}-photo-again`));
  const mask_shows = await imageDiff(bare, photo);
  const table = await lab.mask(uuid);
  // All copies first: each starts from the photo as it is, as in lr_compare_edits.
  const copies: string[] = [];
  for (const [i] of VERSIONS.entries()) copies.push(await lab.copy(uuid, String(i + 1)));
  const compared: Compared[] = [];
  const add = async (what: string, a: Buffer, b: Buffer, copy: string): Promise<void> => {
    const diff = await imageDiff(a, b);
    compared.push({ what, same: isSame(diff, noise), diff, mask_fields_that_differ: differingFields(table, await lab.mask(copy)) });
  };
  // The first copy is rendered before it is written to; the second only after, as lr_compare_edits does.
  await add("a copy as made", photo, await lab.render(copies[0] as string, `${label}-copy1`), copies[0] as string);
  let last: Buffer | null = null;
  for (const [i, v] of VERSIONS.entries()) {
    const copy = copies[i] as string;
    await lab.apply(copy, v.settings);
    const made = await lab.render(copy, `${label}-copy${i + 1}-version${i + 1}`);
    await lab.apply(uuid, v.settings);
    last = await lab.render(uuid, `${label}-photo-version${i + 1}`);
    await add(`copy and photo, ${v.name}`, last, made, copy);
  }
  // Once more: a mask computed again in the background would show only now.
  const copy = copies.at(-1) as string;
  await add("the last copy, rendered again at the end", last as Buffer, await lab.render(copy, `${label}-copy${copies.length}-later`), copy);
  const valid = [
    ...(mask_shows.mean >= SHOWS_MEAN ? [] : [`the mask changes the picture too little (mean ${mask_shows.mean}) to tell whether a copy has it`]),
    ...(noise.mean <= NOISE_MEAN ? [] : [`two renders of the photo itself differ (mean ${noise.mean})`]),
  ];
  return { kind, mask_shows, noise, valid, compared };
}

/** What lr_compare_edits must answer on such a photo, both versions asked for; `untouched`: the photo's settings read as before. */
export function compareWrong(j: Record<string, unknown>, untouched: boolean): string[] {
  const rows = Array.isArray(j["variants"]) ? (j["variants"] as Array<Record<string, unknown>>) : [];
  const checks: Array<[string, boolean]> = [
    ["both versions compared", rows.length === VERSIONS.length && rows.every((r) => r["status"] === "compared")],
    ["both copies removed", Array.isArray(j["copies_removed"]) && j["copies_removed"].length === VERSIONS.length && j["left_behind"] === undefined],
    ["selection_restored true", j["selection_restored"] === true],
    ["the photo not changed", untouched],
  ];
  return checks.filter(([, ok]) => !ok).map(([what]) => what);
}

export type Answer = "SAME" | "DIFFERENT" | "NOT MEASURED";
/** The probe's answer over its photos. A difference on one counts, whatever the others show; SAME needs `wanted` photos measured. */
export function answerOf(all: Measured[], wanted: number): Answer {
  const good = all.filter((m) => m.valid.length === 0);
  if (good.some((m) => m.compared.some((c) => !c.same))) return "DIFFERENT";
  return good.length === wanted && wanted > 0 ? "SAME" : "NOT MEASURED";
}
