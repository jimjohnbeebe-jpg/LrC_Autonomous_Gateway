// The simulated Lightroom's collection and file commands (plugin 0.17.0, plugin\LrC-AVG.lrplugin\
// Transfer.lua): create_collection and collection_photos over SimLibrary's collections, export_photo
// writing a small file into a new folder under `exportDir` as the plugin does under its temp folder,
// and import_photo keeping a path -> uuid catalog. Made up to test the engine, not a claim about
// Lightroom; its rules copy Transfer.lua's (names case aside, nothing written when nothing changes).

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FakePlugin, FakeReply } from "./fake-plugin.js";
import type { SimLibrary } from "./lightroom-sim-library.js";

const ok = (payload: unknown): FakeReply => ({ ok: true, payload });
const fail = (code: string, message: string, recoverable = false): FakeReply => ({ ok: false, error: { code, message, recoverable } });
const EXT: Record<string, string> = { jpeg: ".jpg", png: ".png", tiff: ".tif", jxl: ".jxl", avif: ".avif", original: ".NEF" };
/** What a file of these formats starts with (library\export-format.ts). */
const HEAD: Record<string, string> = { jxl: "\xff\x0a", avif: "\0\0\0\x1cftypavif\0\0\0\0mif1avif" };

export class SimFiles {
  /** Where export_photo writes; the test's Tools gets the same folder as exportDir. */
  exportDir = "";
  /** export_photo waits this long before it answers (the client probe's slow export, T5). */
  delayMs = 0;
  /** Catalog photos by path (import_photo). */
  readonly byPath = new Map<string, string>();
  /** The stacks import_photo's stack_with made: the top's uuid -> its members, top first (issue #139). */
  readonly stacks = new Map<string, string[]>();
  /** The export_photo payloads, in order. */
  readonly exports: Array<Record<string, unknown>> = [];
  /** collection_photos takes nothing (reads back the old membership). */
  dropCollection = false;
  /** collection_photos cannot read the collection back: after_error with this text, no after_in. */
  readBackError: string | null = null;
  /** A plugin from before issues #327 and #353: it exports with the position and does not say so, and drops import presets. */
  oldPlugin = false;
  /** What a Lightroom that does not know JPEG XL and AVIF writes for them: some other file (made up). */
  oldFormats = false;
  private exportCount = 0;
  private nextId = 900;

  private readonly library: SimLibrary;
  /** The refusal for a photo whose original is missing (lightroom-sim.ts missingReply). */
  private readonly missing: (uuid: string) => FakeReply | null;

  constructor(library: SimLibrary, missing: (uuid: string) => FakeReply | null = () => null) {
    this.library = library;
    this.missing = missing;
  }

  install(plugin: FakePlugin): void {
    plugin.handlers.set("create_collection", (p) => this.create(p));
    plugin.handlers.set("collection_photos", (p) => this.change(p));
    plugin.handlers.set("export_photo", (p) => this.export(p));
    plugin.handlers.set("import_photo", (p) => this.import(p));
  }

  private create(p: Record<string, unknown>): FakeReply {
    const name = String(p["name"]);
    const levels = p["set_path"] as string[];
    const setPath = levels.length > 0 ? levels.join(" / ") : undefined;
    const same = (a: string | undefined, b: string | undefined) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
    const found = this.library.collections.find((c) => same(c.name, name) && same(c.set_path, setPath));
    if (found?.smart) return fail("smart_collection", `a smart collection named ${found.name} is already there`);
    const c = found ?? { local_id: this.nextId++, name, smart: false, photos: [], ...(setPath ? { set_path: setPath } : {}) };
    if (!found) this.library.collections.push(c);
    return ok({ local_id: c.local_id, name: c.name, ...(c.set_path ? { set_path: c.set_path } : {}), smart: c.smart, photo_count: c.photos.length, created: !found });
  }

  private change(p: Record<string, unknown>): FakeReply {
    const c = this.library.collections.find((x) => x.local_id === p["collection_id"]);
    if (!c) return fail("unknown_collection", `no collection has id ${String(p["collection_id"])}`);
    if (c.smart) return fail("smart_collection", "a smart collection");
    const uuids = p["uuids"] as string[];
    const found = uuids.filter((u) => this.library.find(u));
    const members = () => found.filter((u) => c.photos.includes(u));
    const before = members();
    if (!this.dropCollection) {
      c.photos = p["remove"] === true ? c.photos.filter((u) => !found.includes(u)) : [...new Set([...c.photos, ...found])];
    }
    return ok({ collection_id: c.local_id, name: c.name, before_in: before, ...(this.readBackError ? { after_error: this.readBackError } : { after_in: members() }), not_found: uuids.filter((u) => !found.includes(u)) });
  }

  private async export(p: Record<string, unknown>): Promise<FakeReply> {
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    const photo = this.library.find(String(p["photo_uuid"]));
    if (!photo) return fail("unknown_photo", `no photo in the catalog has uuid ${String(p["photo_uuid"])}`);
    const missing = this.missing(photo.uuid);
    if (missing) return missing;
    if (this.oldPlugin && HEAD[String(p["format"])] !== undefined) return fail("bad_request", "format must be jpeg, png, tiff or original");
    this.exports.push(p);
    const dir = path.join(this.exportDir, `req-${++this.exportCount}`);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, photo.filename.replace(/\.[^.]+$/, "") + (EXT[String(p["format"])] ?? ".bin"));
    writeFileSync(file, `${this.oldFormats ? "" : (HEAD[String(p["format"])] ?? "")}export of ${photo.uuid}`, "latin1");
    return ok({ uuid: photo.uuid, filename: photo.filename, dir, files: [file], ...(p["remove_location"] === true && !this.oldPlugin ? { remove_location: true } : {}), ...(p["settings"] !== undefined && !this.oldPlugin ? { settings: Object.keys(p["settings"] as object).sort() } : {}), export_ms: 5 });
  }

  private import(p: Record<string, unknown>): FakeReply {
    const file = String(p["path"]);
    // Import.lua (issue #353); an older plugin knows no presets.
    if (!this.oldPlugin && p["metadata_preset"] === "") return fail("bad_request", "metadata_preset must be a preset's id");
    if (file === "") return fail("bad_request", "path must be a non-empty string");
    if (file.endsWith(".bad.jpg")) return fail("import_failed", `Lightroom did not import ${file}: unsupported`);
    const known = this.byPath.get(file);
    if (known) return ok({ status: "already", uuid: known, filename: path.basename(file), capture_time: this.library.meta(known)["capture_time"] });
    const top = p["stack_with"] === undefined ? null : String(p["stack_with"]);
    if (top !== null && !this.library.find(top)) return fail("unknown_photo", `no photo in the catalog has uuid ${top} to stack with; nothing was imported`);
    const uuid = `SIM-IMP-${this.byPath.size + 1}`;
    this.byPath.set(file, uuid);
    this.library.photos.push({ uuid, local_id: 2000 + this.byPath.size, filename: path.basename(file), rating: 0, keywords: [], day: "2026-10-04", gps: null });
    const reply = { status: "imported", uuid, filename: path.basename(file), capture_time: "2026-10-04 12:00:00" };
    if (top === null) return ok(reply);
    // issue #139: the sim keeps the stack in import order (Lightroom's own order below the top is [unverified]).
    const members = this.stacks.get(top) ?? [top];
    members.push(uuid);
    this.stacks.set(top, members);
    return ok({ ...reply, stack: { position: members.length, count: members.length, collapsed: false, top_uuid: top } });
  }
}
