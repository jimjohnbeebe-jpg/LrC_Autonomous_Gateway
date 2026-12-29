// lr_publish_collection (GitHub issue #377; the Lua side is plugin\spec\PublishNow_spec.lua): nothing is published without
// a proposal, a yes and unchanged photos, once; afterwards the photos still waiting are named.

import { beforeEach, describe, expect, it } from "vitest";
import { DELIVERY_DEFS } from "../src/mcp/defs-delivery.js";
import { toToolError } from "../src/mcp/index.js";
import { isReadOnly } from "../src/mcp/profiles.js";
import { MAX_LISTED, publishCollection, type PublishArgs } from "../src/mcp/tools-publish.js";
import { client, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

type Photo = { uuid?: string; filename?: string; status: string; publish_count?: number };
const IDS = { service_id: 7, collection_id: 21 };
let photos: Photo[];
let info: Record<string, unknown>;
/** What Lightroom does once the publish starts. */
let publishes: () => void;

const call = async (args: PublishArgs) => (await tools.call((ctx, a: PublishArgs) => publishCollection(ctx, a, { pollMs: 1, budgetMs: 40 }), args)).json;
const refused = (args: PublishArgs) => call(args).then(() => "no error", (err: unknown) => toToolError(err).code);
const proposed = async (): Promise<string> => String((await call(IDS))["proposal_id"]);

beforeEach(() => {
  photos = [
    { uuid: "A", filename: "a.NEF", status: "never_published", publish_count: 0 },
    { uuid: "B", filename: "b.NEF", status: "edited", publish_count: 1 },
    { uuid: "C", filename: "c.NEF", status: "unchanged", publish_count: 1 },
  ];
  info = { allowed: true, service: "Client site", collection: "Wedding", plugin_id: "com.example", with_location: 0, location_unread: 0 };
  publishes = () => {
    photos = photos.map((p) => ({ ...p, status: "unchanged" }));
    info["run"] = { state: "finished", seconds: 1 };
  };
  plugin.handlers.set("get_publish_status", (p) => ({ ok: true as const, payload: { count: photos.length, photos: photos.slice(Number(p["offset"]), Number(p["offset"]) + Number(p["limit"])) } }));
  plugin.handlers.set("publish_info", () => ({ ok: true as const, payload: info }));
  plugin.handlers.set("publish_now", () => (publishes(), { ok: true as const, payload: { status: "started" } }));
});

describe("the first call", () => {
  it("names the service, the collection and the photos waiting, and publishes nothing", async () => {
    const json = await call(IDS);
    expect(json).toMatchObject({ service: "Client site", collection: "Wedding", waiting: 2, never_published: 1, edited: 1, unchanged: 1, proposal_id: expect.any(String) });
    expect((json["photos"] as Photo[]).map((p) => p.filename)).toEqual(["a.NEF", "b.NEF"]);
    expect(json).not.toHaveProperty("location_note");
    expect(sent("publish_now")).toEqual([]);
  });

  it("reads every page, and lists the first hundred", async () => {
    photos = Array.from({ length: 450 }, (_, i) => ({ uuid: `P${i}`, status: "never_published" }));
    const json = await call(IDS);
    expect(json).toMatchObject({ waiting: 450, photos_not_listed: 450 - MAX_LISTED });
    expect(sent("get_publish_status").map((p) => p["offset"])).toEqual([0, 200, 400]);
  });

  it("warns of GPS positions unless the service's settings take them out", async () => {
    Object.assign(info, { with_location: 2, location_removed: false });
    expect(String((await call(IDS))["location_note"])).toContain("leave it in the files");
    delete info["location_removed"];
    expect(String((await call(IDS))["location_note"])).toContain("is not known");
    Object.assign(info, { with_location: 0, location_unread: 1 });
    expect(String((await call(IDS))["location_note"])).toContain("did not say whether 1 of");
    delete info["with_location"];
    expect(String((await call(IDS))["location_note"])).toContain("did not say whether any of");
    info["location_removed"] = true;
    expect(await call(IDS)).not.toHaveProperty("location_note");
  });

  it("says that photos were taken out of the collection, and refuses the yes when that changed since", async () => {
    photos.push({ uuid: "D", status: "removed", publish_count: 1 });
    const json = await call(IDS);
    expect(json).toMatchObject({ waiting: 2, removed: 1, proposal_id: expect.any(String) });
    expect(String(json["removed_note"])).toContain("take them off the service");
    photos.push({ uuid: "E", status: "removed", publish_count: 1 });
    expect(await refused({ proposal_id: String(json["proposal_id"]), confirm: true })).toBe("COLLECTION_CHANGED");
    expect(sent("publish_now")).toEqual([]);
  });

  it("offers nothing to confirm when no photo waits, or when the status of one could not be read", async () => {
    photos = [{ uuid: "C", status: "unchanged" }, { status: "unavailable" }];
    const json = await call(IDS);
    expect(json).toMatchObject({ waiting: 0, unavailable: 1 });
    expect(json).not.toHaveProperty("proposal_id");
    photos = [{ uuid: "A", status: "edited" }, { status: "unavailable" }];
    expect(await call(IDS)).not.toHaveProperty("proposal_id");
    photos = [{ uuid: "A", status: "edited" }, { status: "edited" }];
    const nameless = await call(IDS);
    expect(nameless).toMatchObject({ waiting: 1, unavailable: 1 });
    expect(nameless).not.toHaveProperty("proposal_id");
    photos = [{ uuid: "C", status: "unchanged" }];
    expect(await call(IDS)).not.toHaveProperty("proposal_id");
  });

  it("is refused while publishing is off, or while the collection is being published", async () => {
    info["allowed"] = false;
    expect(await refused(IDS)).toBe("PUBLISHING_OFF");
    info = { allowed: true, run: { state: "running", seconds: 5 } };
    expect(await refused(IDS)).toBe("PUBLISH_RUNNING");
  });
});

describe("the second call", () => {
  it("publishes that collection, once", async () => {
    const proposal_id = await proposed();
    expect(await call({ proposal_id, confirm: true })).toMatchObject({ state: "finished", asked: 2, still_waiting: 0, photos: [] });
    expect(sent("publish_now")).toEqual([IDS]);
    expect(await refused({ proposal_id, confirm: true })).toBe("PROPOSAL_UNKNOWN");
    expect(sent("publish_now")).toHaveLength(1);
  });

  it("names the photos that still wait", async () => {
    const proposal_id = await proposed();
    publishes = () => {
      photos[0]!.status = "unchanged";
      photos.push({ uuid: "NEW", status: "never_published" });
      info["run"] = { state: "finished", seconds: 1 };
    };
    expect(await call({ proposal_id, confirm: true })).toMatchObject({ still_waiting: 1, photos: [{ uuid: "B", status: "edited" }], next: expect.stringContaining("still wait") });
  });

  it("does not say every photo went when the status of one cannot be read afterwards", async () => {
    const proposal_id = await proposed();
    publishes = () => {
      photos = photos.map((p, i) => (i === 0 ? { status: "unavailable" } : { ...p, status: "unchanged" }));
      info["run"] = { state: "finished", seconds: 1 };
    };
    const json = await call({ proposal_id, confirm: true });
    expect(json).toMatchObject({ state: "not_known", still_waiting: 0, unavailable: 1, next: expect.stringContaining("could not be read") });
    expect(json["next"]).not.toContain("every photo");
  });

  it("says so when Lightroom is not done in time, or stops answering", async () => {
    const first = await proposed();
    publishes = () => (info["run"] = { state: "running", seconds: 1 });
    expect(await call({ proposal_id: first, confirm: true })).toMatchObject({ state: "running", next: expect.stringContaining("do not publish again") });
    delete info["run"];
    const second = await proposed();
    publishes = () => plugin.handlers.set("publish_info", () => ({ ok: false as const, error: { code: "read_failed", message: "no", recoverable: true } }));
    expect(await call({ proposal_id: second, confirm: true })).toMatchObject({ state: "not_known", next: expect.stringContaining("do not publish again") });
  });

  it("is refused when other photos wait than the user agreed to, or another catalog is open", async () => {
    const first = await proposed();
    photos[2]!.status = "edited";
    expect(await refused({ proposal_id: first, confirm: true })).toBe("COLLECTION_CHANGED");
    const unread = await proposed();
    photos.push({ status: "unavailable" });
    expect(await refused({ proposal_id: unread, confirm: true })).toBe("READ_FAILED");
    photos.pop();
    const second = await proposed();
    const hello = client.hello();
    client.hello = () => ({ ...hello!, catalog_path: "D:\\Other.lrcat" });
    expect(await refused({ proposal_id: second, confirm: true })).toBe("WRONG_CATALOG");
    expect(sent("publish_now")).toEqual([]);
  });

  it("does not take an older proposal once a newer one was shown", async () => {
    const first = await proposed();
    await proposed();
    expect(await refused({ proposal_id: first, confirm: true })).toBe("PROPOSAL_UNKNOWN");
  });

  it("passes on the plugin's refusal when publishing was turned off in between", async () => {
    const proposal_id = await proposed();
    plugin.handlers.set("publish_now", () => ({ ok: false as const, error: { code: "publishing_off", message: "Publishing is off.", recoverable: true } }));
    expect(await refused({ proposal_id, confirm: true })).toBe("PUBLISHING_OFF");
  });
});

it("needs both ids or a confirmed proposal, and is no read-only tool", () => {
  const def = DELIVERY_DEFS.find((d) => d.name === "lr_publish_collection")!;
  const ok = (args: unknown) => def.schema.safeParse(args).success;
  expect(ok(IDS)).toBe(true);
  expect(ok({ proposal_id: "x", confirm: true })).toBe(true);
  for (const bad of [{}, { service_id: 7 }, { proposal_id: "x" }, { proposal_id: "x", confirm: false }, { ...IDS, proposal_id: "x", confirm: true }]) expect(ok(bad)).toBe(false);
  expect(isReadOnly(def)).toBe(false);
});
