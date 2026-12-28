// The simulated Lightroom's edit_keyword (KeywordMove.lua, issue #376) over the sim library's keyword paths: a move
// takes the keywords below along and changes the paths photos show. `unexported` holds the paths whose Include on
// Export is off. What Lightroom itself does is `npm run keywords:check`'s to say.

import type { FakeReply } from "./fake-plugin.js";
import type { SimLibrary } from "./lightroom-sim-library.js";

const fold = (s: string): string => s.toLowerCase();
const ok = (payload: unknown): FakeReply => ({ ok: true, payload });
const fail = (code: string, message: string): FakeReply => ({ ok: false, error: { code, message, recoverable: false } });

const under = (path: string, root: string): boolean => fold(path) === fold(root) || fold(path).startsWith(`${fold(root)}|`);

export function editKeyword(lib: SimLibrary, p: Record<string, unknown>): FakeReply {
  const at = (path: string) => lib.keywordTree.find((k) => fold(k) === fold(path));
  const path = at(String(p["path"]));
  if (path === undefined) return fail("unknown_keyword", `no keyword at ${String(p["path"])}`);
  const state = (k: string) => ({
    path: k,
    include_on_export: !lib.unexported.includes(k),
    children: lib.keywordTree.filter((x) => x !== k && under(x, k) && !x.slice(k.length + 1).includes("|")).length,
    photo_count: lib.photos.filter((x) => x.keywords.includes(k)).length,
  });
  const before = state(path);
  const created: string[] = [];
  let now = path;
  if (typeof p["parent_path"] === "string") {
    const want = p["parent_path"];
    if (want !== "" && under(want, path)) return fail("move_into_itself", "a keyword cannot move under itself or under a keyword below it");
    const levels = want === "" ? [] : want.split("|");
    let parent = "";
    for (const level of levels) {
      const next = parent === "" ? level : `${parent}|${level}`;
      const held = at(next);
      if (held === undefined) {
        if (p["create_parents"] !== true) return fail("unknown_parent", `no keyword at ${want}`);
        lib.keywordTree.push(next);
        created.push(next);
      }
      parent = held ?? next;
    }
    const leaf = path.slice(path.lastIndexOf("|") + 1);
    const to = parent === "" ? leaf : `${parent}|${leaf}`;
    const clash = at(to);
    if (clash !== undefined && clash !== path) return fail("keyword_exists", `a keyword ${clash} is already there`);
    const moved = (k: string): string => (under(k, path) ? to + k.slice(path.length) : k);
    for (const list of [lib.keywordTree, lib.unexported, ...lib.photos.map((x) => x.keywords)]) list.splice(0, list.length, ...list.map(moved));
    now = to;
  }
  if (typeof p["include_on_export"] === "boolean") {
    const rest = lib.unexported.filter((k) => k !== now);
    lib.unexported.splice(0, lib.unexported.length, ...rest, ...(p["include_on_export"] ? [] : [now]));
  }
  return ok({ before, after: state(now), created });
}
