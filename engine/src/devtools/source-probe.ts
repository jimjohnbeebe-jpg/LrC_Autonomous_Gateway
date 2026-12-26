// What `npm run source:probe -- --saved` (source-probe-cli.ts, GitHub issue #326) accepts as an answer.

export type Source = { kind?: string; id?: number; name?: string; set?: string | null; path?: string };

/** One source: either a collection of that name, or one said to be of a type the plugin does not know or cannot read. */
export function saysWhichOrThatItCannot(sources: readonly Source[], name: string): boolean {
  const [s, ...rest] = sources;
  if (s === undefined || rest.length > 0) return false;
  return s.kind === "unsupported" || s.kind === "other" || s.kind === "unreadable" || (s.name === name && s.kind?.includes("collection") === true && !s.kind.endsWith("_set"));
}
