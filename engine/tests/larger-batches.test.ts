// GitHub issue #369: long lists of file names, and a metadata export that grows over several calls.

import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ORGANIZE_DEFS } from "../src/mcp/defs-organize.js";
import { toToolError } from "../src/mcp/index.js";
import { searchPhotos } from "../src/mcp/tools-catalog.js";
import { exportMetadata, type ExportMetadataArgs } from "../src/mcp/tools-export-metadata.js";
import { plugin, sent, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);
const uuidOf = (n: number): string => `X${n}`;

/** A catalog of `n` photos; those of `lost` cannot be read. */
function photos(n: number, lost: string[] = []): void {
  const all = Array.from({ length: n }, (_, i) => ({ uuid: uuidOf(i), local_id: i, filename: `X${i}.NEF`, is_virtual_copy: false }));
  const page = (list: typeof all, p: Record<string, unknown>) => ({ ok: true as const, payload: { count: list.length, photos: list.slice(p["offset"] as number, (p["offset"] as number) + (p["limit"] as number)) } });
  plugin.handlers.set("search_photos", (p) => {
    const named = (p["criteria"] as Array<{ combine?: string; entries?: Array<{ value: string }> }>).find((c) => c.combine);
    return page(named ? all.filter((x) => named.entries!.some((e) => x.filename.toLowerCase().includes(e.value.toLowerCase()))) : all, p);
  });
  plugin.handlers.set("get_metadata", (p) => {
    const uuid = String(p["photo_uuid"]);
    if (lost.includes(uuid)) return { ok: false as const, error: { code: "lookup_failed", message: "no", recoverable: true } };
    return { ok: true as const, payload: { uuid, local_id: 1, filename: `${uuid}.NEF` } };
  });
}

describe("file_names", () => {
  it("looks up 250 names in three searches, each photo once", async () => {
    photos(260);
    const file_names = Array.from({ length: 250 }, (_, i) => `x${i}.nef`);
    const { json } = await tools.searchPhotos({ file_names, limit: 5 });
    expect(sent("search_photos")).toHaveLength(3);
    expect(json).toMatchObject({ count: 250, returned: 5, by_name: { missing: [], ambiguous: {} } });
    expect(Object.keys((json["by_name"] as { resolved: object }).resolved)).toHaveLength(250);
    expect(json).not.toHaveProperty("not_yet");
  });
  it("names what the time did not reach, and calls none of it missing", async () => {
    photos(3);
    let t = 0;
    const file_names = Array.from({ length: 150 }, (_, i) => `X${i}.NEF`);
    const { json } = await tools.call((ctx, a: { file_names: string[] }) => searchPhotos(ctx, a, { now: () => (t += 31_000), ms: 30_000 }), { file_names });
    expect(json["not_yet"]).toEqual(file_names.slice(100));
    expect((json["by_name"] as { missing: string[] }).missing).toEqual(file_names.slice(3, 100));
  });
});

describe("lr_export_metadata over several calls", () => {
  const run = (args: ExportMetadataArgs, ms?: number) => tools.call((ctx, a: ExportMetadataArgs) => exportMetadata(ctx, a, ms), args).then((o) => o.json);
  const read = (j: Record<string, unknown>) => JSON.parse(readFileSync(String(j["file"]), "utf8")) as { exported: string; photos: Array<{ uuid: string }>; count: number };

  it("grows one file that is whole after every call", async () => {
    photos(130, [uuidOf(0), uuidOf(1), uuidOf(77)]);
    let j = await run({ collection_id: 4, folder: path.join(tmp, "m") }, -1);
    let calls = 1;
    for (; j["complete"] === false; calls++) {
      const now = read(j);
      expect(now.count).toBe(now.photos.length);
      expect(now.count).toBe(j["exported"]);
      j = await run({ export_id: String(j["export_id"]) }, 20);
    }
    expect(calls).toBeGreaterThan(1);
    expect(j).toMatchObject({ complete: true, exported: 127 });
    expect(j).not.toHaveProperty("export_id");
    const all = read(j);
    expect([all.count, all.photos.length, new Set(all.photos.map((p) => p.uuid)).size]).toEqual([127, 127, 127]);
  });

  it("writes nothing into a file someone changed, and forgets an export that ended", async () => {
    photos(3);
    const j = await run({ collection_id: 4, folder: path.join(tmp, "c") }, -1);
    appendFileSync(String(j["file"]), "mine");
    expect(await codeOf(run({ export_id: String(j["export_id"]) }))).toBe("FILE_CHANGED");
    expect(readFileSync(String(j["file"]), "utf8").endsWith("mine")).toBe(true);
    expect(await codeOf(run({ export_id: "gone" }))).toBe("EXPORT_EXPIRED");
    photos(0);
    expect(await codeOf(run({ collection_id: 4, folder: path.join(tmp, "e") }))).toBe("NO_PHOTOS");
  });

  it("keeps an unfinished export while another one is started and ends", async () => {
    photos(130);
    const first = await run({ collection_id: 4, folder: path.join(tmp, "one") }, -1);
    expect(first["complete"]).toBe(false);
    photos(130);
    let second = await run({ collection_id: 4, folder: path.join(tmp, "two") }, -1);
    while (second["complete"] === false) second = await run({ export_id: String(second["export_id"]) });
    expect(await run({ export_id: String(first["export_id"]) })).toMatchObject({ file: first["file"], complete: true, exported: 130 });
  });

  it("takes only arguments that belong together", () => {
    const { schema } = ORGANIZE_DEFS.find((d) => d.name === "lr_export_metadata")!;
    const ok = (a: unknown): boolean => schema.safeParse(a).success;
    expect([ok({}), ok({ from_folder: "D:\\a", include_subfolders: true, develop: true }), ok({ export_id: "x" })]).toEqual([true, true, true]);
    expect([ok({ export_id: "x", develop: true }), ok({ uuids: ["a"], collection_id: 1 }), ok({ include_subfolders: true })]).toEqual([false, false, false]);
  });
});
