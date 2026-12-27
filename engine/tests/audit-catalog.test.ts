// GitHub issue #309 group 4: lr_audit_catalog against the simulated Lightroom (the Lua side is plugin\spec\Audit_spec.lua).

import { beforeEach, describe, expect, it } from "vitest";
import type { AuditPhoto } from "../src/bridge/index.js";
import { judge } from "../src/library/audit.js";
import { AUDIT_DEFS } from "../src/mcp/defs-audit.js";
import { toToolError } from "../src/mcp/index.js";
import { KEEP_MS, auditCatalog, type AuditArgs } from "../src/mcp/tools-audit.js";
import { plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const CATALOG = "C:\\Cat\\Main.lrcat";
const clean: AuditPhoto = { virtual_copy: false, original: true, smart_preview: "present", copyright: true, usage_terms: false, alt_text: true, gps: false, ai_pending: 0, ai_failed: 0 };
const photo = (uuid: string, more: Partial<AuditPhoto> = {}): AuditPhoto => ({ ...clean, uuid, filename: `${uuid}.NEF`, ...more });

let photos: AuditPhoto[];
/** Photos one command returns, as if its seconds were over. */
let pageSize: number;
let catalog: string;
beforeEach(() => {
  [photos, pageSize, catalog] = [[], 1000, CATALOG];
  plugin.handlers.set("audit_photos", (p) => ({ ok: true as const, payload: { catalog_path: catalog, count: photos.length, photos: photos.slice(p["offset"] as number, (p["offset"] as number) + pageSize) } }));
  plugin.handlers.set("get_publish_status", () => ({ ok: true as const, payload: { count: 0, services: [] } }));
});

/** Every look at the clock is `step` ms later: with 31 000 each call sends one command. */
const clock = (step = 0) => { let t = 0; return { now: () => (t += step), ms: 30_000 }; };
const audit = async (args: AuditArgs = {}, budget = clock()) => (await tools.call((ctx, a: AuditArgs) => auditCatalog(ctx, a, budget), args)).json;
const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);

describe("judge", () => {
  it("tells a finding from a clean photo and from a fact Lightroom did not give", () => {
    expect(judge("offline_original", { original: false })).toEqual({});
    expect(judge("offline_original", { original: true })).toBe(false);
    expect(judge("offline_original", {})).toBeNull();
    expect([judge("missing_smart_preview", { smart_preview: "absent" }), judge("missing_smart_preview", { video: true }), judge("missing_smart_preview", {})]).toEqual([{}, false, null]);
    expect(judge("ai_masks", { ai_pending: 2, ai_failed: 1 })).toEqual({ evidence: "1 failed, 2 without a result" });
    expect([judge("ai_masks", { ai_pending: 0, ai_failed: 0 }), judge("ai_masks", { video: true }), judge("ai_masks", {})]).toEqual([false, false, null]);
    expect([judge("missing_rights", { copyright: false, usage_terms: false }), judge("missing_rights", { copyright: false, usage_terms: true }), judge("missing_rights", {})]).toEqual([{}, false, null]);
    expect([judge("gps", { gps: true }), judge("gps", { gps: false }), judge("gps", {})]).toEqual([{}, false, null]);
    expect([judge("missing_alt_text", { alt_text: false }), judge("missing_alt_text", {})]).toEqual([{}, null]);
  });
});

describe("lr_audit_catalog", () => {
  it("counts each check, and leaves alt text and GPS out unless asked for", async () => {
    photos = [photo("A", { original: false, copyright: false }), photo("B", { ai_failed: 1 }), photo("C", { smart_preview: "absent", gps: true, alt_text: false })];
    const j = await audit();
    expect(j).toMatchObject({ complete: true, photos: 3, scanned: 3, left_out: ["missing_alt_text", "gps"] });
    expect(j["checks"]).toEqual({
      offline_original: { found: 1, not_checked: 0 }, missing_smart_preview: { found: 1, not_checked: 0 }, ai_masks: { found: 1, not_checked: 0 },
      duplicate_name: { found: 0, not_checked: 0 }, missing_rights: { found: 1, not_checked: 0 }, unpublished_edits: { found: 0, not_checked: 0 },
    });
    expect(sent("audit_photos")[0]).toMatchObject({ offset: 0, reads: ["original", "smart_preview", "ai_masks", "path", "rights"], watch: { ids: [] } });
    const only = await audit({ checks: ["gps", "missing_alt_text"], show: "gps" });
    expect(only).toMatchObject({ checks: { gps: { found: 1 }, missing_alt_text: { found: 1 } }, shown: { check: "gps", count: 1, has_more: false, photos: [{ uuid: "C", filename: "C.NEF" }] } });
    expect(sent("audit_photos")[1]).not.toHaveProperty("watch");
  });

  it("gives the expected path of each photo listed, and how many are in each folder (issue #329)", async () => {
    photos = [photo("A", { original: false, path: "E:\\Trip\\1.NEF" }), photo("B", { original: false, path: "E:\\Trip\\2.NEF" }), photo("C", { original: false, path: "F:\\x\\3.NEF" })];
    expect((await audit({ show: "offline_original", limit: 1 }))["shown"]).toEqual({
      check: "offline_original", count: 3, folders: [{ folder: "E:\\Trip", photos: 2 }, { folder: "F:\\x", photos: 1 }], offset: 0, has_more: true, photos: [{ uuid: "A", filename: "A.NEF", path: "E:\\Trip\\1.NEF" }],
    });
  });

  it("counts what it could not read as not checked, never as clean", async () => {
    const { original: _o, ai_pending: _p, ...rest } = photo("A");
    photos = [rest, { unreadable: true }];
    expect((await audit())["checks"]).toMatchObject({ offline_original: { found: 0, not_checked: 2 }, ai_masks: { found: 0, not_checked: 2 }, missing_rights: { found: 0, not_checked: 1 }, duplicate_name: { found: 0, not_checked: 1 } });
  });

  it("goes on over several calls, and says what is not finished", async () => {
    photos = ["A", "B", "C"].map((u) => photo(u, { original: false }));
    pageSize = 2;
    const first = await audit({}, clock(31_000));
    expect(first).toMatchObject({ complete: false, scanned: 2, photos: 3, checks: { offline_original: { found: 2, not_checked: 1 }, unpublished_edits: { found: 0, not_checked: 3 } } });
    expect(first["next"]).toContain(String(first["audit_id"]));
    const audit_id = first["audit_id"] as string;
    const second = await audit({ audit_id }, clock(31_000));
    expect(second).toMatchObject({ complete: false, scanned: 3, checks: { offline_original: { found: 3, not_checked: 0 }, unpublished_edits: { not_checked: 3 } } });
    expect(second["next"]).toContain("publish services");
    const last = await audit({ audit_id, show: "offline_original", limit: 2 });
    expect(last).toMatchObject({ complete: true, shown: { count: 3, has_more: true, photos: [{ uuid: "A" }, { uuid: "B" }] } });
    expect((await audit({ audit_id, show: "offline_original", offset: 2 }))["shown"]).toMatchObject({ has_more: false, photos: [{ uuid: "C" }] });
    expect(sent("audit_photos").map((p) => p["offset"])).toEqual([0, 2]);
  });

  it("groups file names case aside, without virtual copies", async () => {
    photos = [photo("A", { filename: "IMG_1.jpg" }), photo("B"), photo("C", { filename: "img_1.JPG" }), photo("V", { filename: "B.NEF", virtual_copy: true, copy_name: "Copy 1" })];
    expect((await audit({ show: "duplicate_name" }))["shown"]).toMatchObject({ count: 2, photos: [{ uuid: "A", evidence: "2 photos have this name" }, { uuid: "C" }] });
  });

  it("finds edits not published in every collection, once per photo, and says when some could not be read", async () => {
    photos = [photo("A"), photo("B")];
    let broken = false;
    plugin.handlers.set("get_publish_status", (p) => {
      if (p["collection_id"] === 22 && broken) return { ok: false as const, error: { code: "read_failed", message: "no", recoverable: true } };
      if (p["collection_id"] !== undefined) return { ok: true as const, payload: { count: 2, photos: [{ uuid: "A", filename: "A.NEF", status: "edited" }, { uuid: "B", status: "unchanged" }] } };
      if (p["service_id"] !== undefined) return { ok: true as const, payload: { count: 2, collections: [{ collection_id: 21, path: "x" }, { collection_id: 22, path: "y" }] } };
      return { ok: true as const, payload: { count: 1, services: [{ service_id: 7, name: "Site" }] } };
    });
    expect(await audit({ show: "unpublished_edits" })).toMatchObject({ complete: true, checks: { unpublished_edits: { found: 1, not_checked: 0 } }, shown: { photos: [{ uuid: "A", filename: "A.NEF" }] } });
    broken = true;
    const j = await audit();
    expect(j).toMatchObject({ complete: true, checks: { unpublished_edits: { found: 1, not_checked: 1 } } });
    expect(String(j["notes"])).toContain("not complete");
  });

  it("says so when photos came or went, and ends when another catalog is open", async () => {
    photos = ["A", "B", "C"].map((u) => photo(u));
    pageSize = 2;
    const { audit_id } = (await audit({}, clock(31_000))) as { audit_id: string };
    photos.shift(); // C is now where the first page ended
    const j = await audit({ audit_id });
    expect(j["complete"]).toBe(true);
    expect(String(j["notes"])).toContain("added to or removed");
    photos = ["A", "B", "C"].map((u) => photo(u));
    const again = (await audit({}, clock(31_000))) as { audit_id: string };
    catalog = "C:\\Cat\\Other.lrcat";
    expect(await codeOf(audit({ audit_id: again.audit_id }))).toBe("AUDIT_EXPIRED");
  });

  it("refuses an audit it no longer keeps, a check it did not run, and an older plugin", async () => {
    photos = [photo("A")];
    const { audit_id } = (await audit({ checks: ["gps"] })) as { audit_id: string };
    expect(await codeOf(audit({ audit_id, show: "ai_masks" }))).toBe("INVALID_ARGUMENTS");
    expect(await codeOf(audit({ audit_id }, { now: () => KEEP_MS * 2, ms: 30_000 }))).toBe("AUDIT_EXPIRED");
    expect(await codeOf(audit({ audit_id: "x" }))).toBe("AUDIT_EXPIRED");
    plugin.handlers.set("audit_photos", () => ({ ok: false as const, error: { code: "unknown_command", message: "no", recoverable: false } }));
    expect(await codeOf(audit())).toBe("FEATURE_UNAVAILABLE");
  });

  it("goes on after an unanswered publish command instead of calling it done", async () => {
    photos = [photo("A")];
    let fail = true;
    const { client } = await import("./helpers/sync-harness.js");
    const request = client.request.bind(client);
    const { BridgeError } = await import("../src/bridge/index.js");
    client.request = ((name: never, ...rest: [never]) => (name === "get_publish_status" && fail ? Promise.reject(new BridgeError("timeout", "no answer", true)) : request(name, ...rest))) as typeof client.request;
    const { audit_id } = (await audit({}, clock(31_000))) as { audit_id: string };
    expect(await codeOf(audit({ audit_id }))).toBe("BRIDGE_TIMEOUT");
    fail = false;
    expect(await audit({ audit_id })).toMatchObject({ complete: true, checks: { unpublished_edits: { found: 0, not_checked: 0 } } });
  });

  it("takes checks only for a new audit, limit and offset only with show", () => {
    const ok = (args: unknown) => AUDIT_DEFS[0]?.schema.safeParse(args).success;
    for (const good of [{}, { checks: ["gps"], show: "gps", limit: 200 }, { audit_id: "x", show: "gps", offset: 5 }]) expect(ok(good)).toBe(true);
    for (const bad of [{ checks: [] }, { checks: ["gps", "gps"] }, { checks: ["x"] }, { audit_id: "x", checks: ["gps"] }, { limit: 5 }, { show: "gps", limit: 201 }]) expect(ok(bad)).toBe(false);
  });
});
