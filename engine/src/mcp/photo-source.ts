// A long list of photos, read page by page: a collection, a folder, a range of days or the selection (issues #401, #369).
// The page is the plugin's largest; the caller decides after each one whether its time is up, and goes on with the same
// PhotoList later. A list that changes while it is read is refused, since a photo could be passed over.

import { CATALOG_READ_TIMEOUT_MS, MAX_PAGE, folderPath, searchCriteria } from "../library/index.js";
import type { BridgeClient, CommandPayloads, CommandResult } from "../bridge/index.js";
import { findCollection } from "./collection-find.js";
import { ToolError } from "./errors.js";

export type SourceArgs = {
  collection_id?: number | undefined;
  collection?: string | undefined;
  folder?: string | undefined;
  include_subfolders?: boolean | undefined;
  start_date?: string | undefined;
  end_date?: string | undefined;
};
export type ListedPhoto = CommandResult<"search_photos">["photos"][number];

const SOURCES = ["collection_id", "collection", "folder", "start_date", "end_date"] as const;
export const namesSource = (args: SourceArgs): boolean => SOURCES.some((key) => args[key] !== undefined);

const tooMany = (count: number, max: number, selection: boolean): ToolError =>
  new ToolError("TOO_MANY_PHOTOS", `${count} photos ${selection ? "are selected" : "match"}; at most ${max} are read in one go. ${selection ? "Select fewer" : "Narrow it by folder, collection or days"}.`, false);

export class PhotoList {
  readonly photos: ListedPhoto[] = [];
  count: number | null = null;
  private asked = 0;
  private readonly seen = new Set<string | number>();
  private search: Omit<CommandPayloads["search_photos"], "offset" | "limit"> | null = null;

  private readonly client: BridgeClient;
  private readonly args: SourceArgs;
  private readonly max: number;
  private readonly light: boolean;

  constructor(client: BridgeClient, args: SourceArgs, max: number, light = false) {
    this.client = client;
    this.args = args;
    this.max = max;
    this.light = light;
  }

  get complete(): boolean {
    return this.count !== null && this.asked >= this.count;
  }

  private async page(): Promise<{ count: number; photos: ListedPhoto[] }> {
    const { args, client } = this;
    const light = this.light ? { light: true as const } : {};
    if (!namesSource(args)) {
      const r = await client.request("get_selection", { max: MAX_PAGE, ...(this.asked > 0 ? { offset: this.asked } : {}), ...light }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
      if (r.count > MAX_PAGE && r.offset === undefined) throw new ToolError("PLUGIN_TOO_OLD", `Lightroom runs an LrC-AVG plugin that reads at most ${MAX_PAGE} selected photos. Restart Lightroom so it loads the current plugin.`, false);
      return r;
    }
    if (!this.search) {
      const id = args.collection !== undefined ? (await findCollection(client, args.collection)).local_id : args.collection_id;
      this.search = {
        criteria: searchCriteria({ start_date: args.start_date, end_date: args.end_date }),
        ...(id !== undefined ? { collection_id: id } : {}),
        ...(args.folder !== undefined ? { folder: folderPath(args.folder), include_subfolders: args.include_subfolders === true } : {}),
      };
    }
    return client.request("search_photos", { ...this.search, offset: this.asked, limit: MAX_PAGE, ...light }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
  }

  /** One page further. */
  async next(): Promise<void> {
    const r = await this.page();
    if (r.count > this.max) throw tooMany(r.count, this.max, !namesSource(this.args));
    if (this.count !== null && r.count !== this.count) throw new ToolError("LIST_CHANGED", `The list changed while it was read (${this.count} photos, now ${r.count}), so photos could be missed. Start again.`, true);
    if (r.photos.length === 0 && this.asked < r.count) throw new ToolError("SEARCH_INCOMPLETE", "Lightroom answered an empty page before the list ended. Start again.", true);
    // The selection comes with the active photo first, so another active photo moves the pages. As many different photos as the
    // count says are all of them; a photo that comes twice means that another one was passed over.
    for (const p of r.photos) {
      if (this.seen.has(p.uuid ?? p.local_id)) throw new ToolError("LIST_CHANGED", "The order of the photos changed while they were read (a click on another photo does it), so photos could be missed. Start again.", true);
      this.seen.add(p.uuid ?? p.local_id);
    }
    this.count = r.count;
    this.asked += r.photos.length;
    this.photos.push(...r.photos);
  }
}
