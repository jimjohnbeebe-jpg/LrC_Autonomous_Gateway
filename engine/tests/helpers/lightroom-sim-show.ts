// The simulated Lightroom's show_photos and quick_collection_photos (ShowPhotos.lua, QuickCollection.lua; issues #358, #374)
// over the sim library: what is open, what is selected and the module are kept in `SimScreen`, and get_active_sources and
// get_selection answer from it. What Lightroom itself shows is `npm run show:check`'s to say.

import type { FakePlugin, FakeReply } from "./fake-plugin.js";
import type { LightroomSim } from "./lightroom-sim.js";

const ok = (payload: unknown): FakeReply => ({ ok: true, payload });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
type Source = { kind: string; id?: number; name?: string; path?: string };

export class SimScreen {
  source: Source = { kind: "all_photographs" };
  selected: string[] = [];
  module = "library";
  readonly quick = new Set<string>();
  /** Photos a filter hides. */
  readonly filtered = new Set<string>();
  /** The filter itself (issue #375); null: a plugin that does not tell. With stars it hides every photo: the sim's have none. */
  filter: Record<string, unknown> | null = null;
  /** The way back leaves the filter off. */
  forgets = false;
  /** Added to every answer (view_error, ...). */
  extra: Record<string, unknown> = {};
  private readonly lr: LightroomSim;

  constructor(lr: LightroomSim, plugin: FakePlugin) {
    this.lr = lr;
    plugin.handlers.set("show_photos", (p) => this.show(p));
    plugin.handlers.set("quick_collection_photos", (p) => {
      const uuids = p["uuids"] as string[];
      const sent = uuids.filter((u) => lr.library.find(u));
      for (const u of sent) p["remove"] === true ? this.quick.delete(u) : this.quick.add(u);
      return ok({ sent, not_found: uuids.filter((u) => !sent.includes(u)), returned: "nil" });
    });
    plugin.handlers.set("set_view_filter", (p) => {
      const before = this.filter ?? { filtersActive: false };
      this.filter = { ...before, ...(p["filter"] as object | undefined) };
      return ok({ before, after: this.filter });
    });
    plugin.handlers.set("get_active_sources", () => ok({ selected_count: this.selected.length, sources: [this.source], ...(this.filter ? { filter: this.filter } : {}) }));
    plugin.handlers.set("get_catalog_info", () => ok({ path: "D:\\Checks.lrcat", platform: "windows", features: [] }));
    plugin.handlers.set("get_selection", () => ok({ count: this.selected.length, photos: this.selected.map((uuid) => ({ uuid, local_id: 1, filename: "x.JPG" })) }));
  }

  private state() {
    return { module: this.module, sources: [this.source], ...(this.selected[0] !== undefined ? { active: this.selected[0] } : {}), uuids: [...this.selected], selected_count: this.selected.length, ...(this.filter ? { filter: this.filter } : {}) };
  }

  /** Lightroom keeps a filter for each source: another one opens with it off, and so does the way back (SHOW-358-374.md "Observed"). */
  private open(source: Source): void {
    if (this.filter && (source.kind !== this.source.kind || source.id !== this.source.id || source.path !== this.source.path)) this.filter = { ...this.filter, filtersActive: false };
    this.source = source;
  }

  private showing(uuid: string): boolean {
    if (this.filtered.has(uuid) || (this.filter?.["filtersActive"] === true && Number(this.filter["minRating"]) > 0)) return false;
    const photo = this.lr.library.find(uuid);
    if (this.source.kind === "quick_collection") return this.quick.has(uuid);
    if (this.source.kind === "folder") return photo !== undefined && this.lr.library.folderOf(photo) === this.source.path;
    if (this.source.id !== undefined) return this.lr.library.collections.find((c) => c.local_id === this.source.id)?.photos.includes(uuid) ?? false;
    return photo !== undefined;
  }

  private show(p: Record<string, unknown>): FakeReply {
    const before = this.state();
    const was = this.source;
    const source = p["source"] as Source | undefined;
    const filter = this.filter;
    if (source) this.open(source.kind === "collection" ? { ...source, name: this.lr.library.collections.find((c) => c.local_id === source.id)?.name ?? "?" } : source);
    const uuids = p["uuids"] as string[] | undefined;
    const r: Record<string, unknown> = {};
    if (uuids) {
      if (!source && uuids.some((u) => !this.showing(u))) this.open({ kind: "all_photographs" });
      const shown = uuids.filter((u) => this.showing(u));
      Object.assign(r, { shown, hidden: uuids.filter((u) => !shown.includes(u)).map((uuid) => ({ uuid, filename: "x.JPG", why: "not_showing" })) });
      if (shown.length < uuids.length && this.filter) Object.assign(r, { filter: this.filter, searched_all: !source || source.kind === "all_photographs" });
      if (shown.length === 0) {
        const switched = !same(this.source, was);
        this.source = was;
        if (switched && filter?.["filtersActive"] === true) [this.filter, r["filter_back"]] = [this.forgets ? this.filter : filter, true];
        return ok({ before, after: this.state(), ...r, put_back: true, ...this.extra });
      }
      this.selected = shown;
      r["selected"] = true;
    }
    if (p["select_none"] === true) [this.selected, r["selected"]] = [[], true];
    const view = p["view"];
    if (view !== undefined || p["reveal"] !== undefined) this.module = p["reveal"] !== undefined || view === "develop" || view === "before_after" ? "develop" : "library";
    return ok({ before, after: this.state(), ...r, ...this.extra });
  }
}
