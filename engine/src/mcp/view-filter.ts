// The Library filter in words and as data (GitHub issue #375), and lr_set_library_filter. The field names are those Lightroom
// 16.1 answered in probe P13 [handle: docs\reports\phase11\PARITY-PROBES\p13-filmstrip.json of pull request 442]. A rating with
// ">=" was set there; the other operators, which label1 to label5 are which color, and the text search are [unverified] until
// `npm run filter:check`. A field this file does not know is named as it is, never left out.

import type { CommandResult } from "../bridge/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError } from "./errors.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type FilterData = Record<string, unknown>;

/** Lightroom's fields for the label colors, in the order of its Color Label menu [unverified, see above]. */
const LABEL_FIELDS = { red: "label1", yellow: "label2", green: "label3", blue: "label4", purple: "label5", none: "noLabel", other: "customLabel" } as const;
export type FilterLabel = keyof typeof LABEL_FIELDS;
export const FILTER_LABELS = Object.keys(LABEL_FIELDS) as FilterLabel[];
const STAR_OPS = { at_least: ">=", at_most: "<=", exactly: "==" } as const;
export type StarsMatch = keyof typeof STAR_OPS;
export const STARS_MATCH = Object.keys(STAR_OPS) as StarsMatch[];
const STAR_WORDS: Readonly<Record<string, string>> = { ">=": "or more", "<=": "or fewer", "==": "exactly" };

/**
 * Lightroom's words for the flag condition. `flagged` is what it gave when Jim clicked the pick flag in the filter bar [handle:
 * docs\reports\phase11\FILTER-375-370.md "Observed", Jim's session]; `rejected` and `unflagged` are guesses after it, [unverified] until
 * `npm run filter:check` has shown the right photos with them.
 */
const FLAG_VALUES = { pick: "flagged", reject: "rejected", none: "unflagged" } as const;
export type FilterFlag = keyof typeof FLAG_VALUES;
export const FILTER_FLAGS = Object.keys(FLAG_VALUES) as FilterFlag[];

/** Named by the words below, or no condition of their own. */
const KNOWN: ReadonlySet<string> = new Set([
  "filtersActive", "searchStringActive", "columnBrowserActive", "minRating", "ratingOp", "labelOp", "searchString", "searchOp", "searchTarget", "pick", ...Object.values(LABEL_FIELDS),
]);

/** How Lightroom answers a field that holds no value (p13-filmstrip.json). */
const NO_VALUE = "<nil>";
/**
 * The conditions a new filter does not set (the flag when none is asked for; edits, copies and stacks, whose values no probe has seen): a new filter sends each as Lightroom answers it when
 * it is not set, so that one the user made does not go on hiding photos (Greptile, PR #464). A filter set back with these words read
 * the same [handle: p13-filmstrip.json "filter put back"], and they take out a flag condition the user set [handle:
 * docs\reports\phase11\FILTER-375-370.md "Observed", Jim's session]. For the other conditions that is [unverified], so one
 * that stays is named in the answer.
 */
const UNSET = ["pick", "edit", "whichCopies", "stack", "export", "likes", "comments"] as const;
const isUnset = (k: string): boolean => (UNSET as readonly string[]).includes(k);

function attributeWords(f: FilterData): string[] {
  const stars = Number(f["minRating"] ?? 0);
  const op = String(f["ratingOp"] ?? ">=");
  const labels = FILTER_LABELS.filter((l) => f[LABEL_FIELDS[l]] === true);
  const flag = f["pick"];
  const flagName = FILTER_FLAGS.find((n) => FLAG_VALUES[n] === flag);
  // Three stars or fewer hides photos, and so does exactly none; "0 or more" does not.
  const rated = stars > 0 || op !== ">=";
  const others = Object.entries(f).filter(([k, v]) => !KNOWN.has(k) && !k.startsWith("columnBrowser") && v !== false && v !== "" && v !== NO_VALUE && !(Array.isArray(v) && v.length === 0));
  return [
    ...(rated ? [`${stars} stars ${STAR_WORDS[op] ?? op}`] : []),
    ...(labels.length > 0 ? [`color label ${labels.join(" or ")}`] : []),
    ...(flagName !== undefined ? [`flag ${flagName}`] : flag === undefined || flag === NO_VALUE || flag === "" || flag === false ? [] : [`flag ${JSON.stringify(flag)}`]),
    ...others.map(([k, v]) => `${k} ${JSON.stringify(v)}`),
  ];
}

/** What a filter lets through, one entry per condition; none when it hides nothing. */
export function filterWords(f: FilterData): string[] {
  const text = typeof f["searchString"] === "string" ? f["searchString"] : "";
  return [
    ...(f["searchStringActive"] === true && text !== "" ? [`text ${JSON.stringify(text)}`] : []),
    ...(f["filtersActive"] === true ? attributeWords(f) : []),
    ...(f["columnBrowserActive"] === true ? ["the Metadata columns, whose values are in `data`"] : []),
  ];
}

const HIDES = "A Library filter is on: the user sees only the photos that pass it, while the tools find the others too. Say so when you talk about \"these photos\".";

/** `library_filter` for the tools that say what is open; {} when the plugin did not read it (older, or a batch has the view). */
export function filterFields(r: { filter?: FilterData | undefined; filter_error?: string | undefined }): Record<string, unknown> {
  if (r.filter_error !== undefined) return { library_filter: null, library_filter_note: `Whether a Library filter hides photos could not be read: ${r.filter_error}.` };
  if (r.filter === undefined) return {};
  const shows_only = filterWords(r.filter);
  const data = Object.fromEntries(Object.entries(r.filter).filter(([k, v]) => v !== NO_VALUE || k === "searchString"));
  return shows_only.length === 0 ? { library_filter: { on: false } } : { library_filter: { on: true, shows_only, data }, library_filter_note: HIDES };
}

export type SetFilterArgs = {
  stars?: number | undefined;
  stars_match?: StarsMatch | undefined;
  labels?: FilterLabel[] | undefined;
  flag?: FilterFlag | undefined;
  text?: string | undefined;
  clear?: boolean | undefined;
  restore?: FilterData | undefined;
  show_filter_bar?: boolean | undefined;
};

const OFF = { filtersActive: false, searchStringActive: false, columnBrowserActive: false } as const;

/** The fields to send, or undefined to keep the filter. Lightroom keeps a field that is left out (P13), so a new filter names every one it knows. */
function filterOf(args: SetFilterArgs): FilterData | undefined {
  if (args.restore !== undefined) return args.restore;
  if (args.clear === true) return { ...OFF };
  const byStars = args.stars !== undefined;
  const labels = args.labels ?? [];
  if (!byStars && labels.length === 0 && args.flag === undefined && args.text === undefined) return undefined;
  return {
    ...OFF,
    filtersActive: byStars || labels.length > 0 || args.flag !== undefined,
    minRating: args.stars ?? 0,
    ratingOp: STAR_OPS[args.stars_match ?? "at_least"],
    labelOp: "any",
    ...Object.fromEntries(FILTER_LABELS.map((l) => [LABEL_FIELDS[l], labels.includes(l)])),
    gpsLocation: false,
    ...Object.fromEntries(UNSET.map((k) => [k, NO_VALUE])),
    ...(args.flag !== undefined ? { pick: FLAG_VALUES[args.flag] } : {}),
    ...(args.text !== undefined ? { searchStringActive: true, searchString: args.text, searchOp: "all", searchTarget: "all" } : {}),
  };
}

/** The fields Lightroom did not take. */
const refused = (want: FilterData, after: FilterData): string[] => Object.keys(want).filter((k) => !(isUnset(k) && want[k] === NO_VALUE) && JSON.stringify(after[k]) !== JSON.stringify(want[k]));

/** Lightroom stores a filter at once and changes the photos on show later; the plugin waits for that (ViewFilter.lua settle). */
const LIST_NOTES = {
  changed: undefined,
  unchanged: "The photos on show did not change: the filter lets the same ones through, or Lightroom has not applied it yet. Look with lr_get_selected_photos, scope filmstrip, before you name photos or numbers.",
  moving: "Lightroom was still changing the photos on show: look again with lr_get_selected_photos, scope filmstrip, before you name photos or numbers.",
} as const;

export async function setLibraryFilter(ctx: ToolContext, args: SetFilterArgs): Promise<ToolOutput> {
  return run(ctx, "lr_set_library_filter", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_set_library_filter", async () => {
      const filter = filterOf(args);
      const bar = args.show_filter_bar;
      const r: CommandResult<"set_view_filter"> = await ctx.deps.client.request("set_view_filter", { ...(filter !== undefined ? { filter } : {}), ...(bar !== undefined ? { show_bar: bar } : {}) }, { timeoutMs: WRITE_TIMEOUT_MS });
      const undo = `To put the earlier filter back, call lr_set_library_filter with ${JSON.stringify({ restore: r.before })}, with the same collection or folder open.`;
      const why = r.write_error ?? (r.after === undefined ? `it could not be read back (${r.after_error ?? "no answer"})` : null);
      if (why !== null || r.after === undefined) throw new ToolError("FILTER_NOT_SET", `Lightroom did not set the filter: ${why}. ${undo}`, false, { before: r.before, after: r.after ?? null });
      const kept = filter === undefined ? [] : refused(filter, r.after);
      if (kept.length > 0) throw new ToolError("FILTER_NOT_SET", `Lightroom did not take ${kept.join(", ")}: \`after\` is the filter now. ${undo}`, false, { before: r.before, after: r.after });
      const before = filterWords(r.before);
      const note = r.list === undefined ? undefined : LIST_NOTES[r.list];
      const old = filter === undefined || args.restore !== undefined || args.clear === true ? [] : UNSET.filter((k) => !(k === "pick" && args.flag !== undefined) && (r.after?.[k] ?? NO_VALUE) !== NO_VALUE);
      const json = { ...filterFields({ filter: r.after }), before: { on: before.length > 0, shows_only: before }, ...(r.on_show !== undefined ? { on_show: r.on_show } : {}), ...(note !== undefined ? { on_show_note: note } : {}), ...(old.length > 0 ? { still_on: old, still_on_note: "These conditions of the earlier filter are still on and hide photos too: Lightroom did not take them out. Tell the user, who can click them off in the filter bar." } : {}), undo };
      return { json, log: { before: r.before, after: r.after, list: r.list, on_show: r.on_show } };
    });
  });
}
