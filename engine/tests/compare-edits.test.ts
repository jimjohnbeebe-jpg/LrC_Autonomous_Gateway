// lr_compare_edits (issue #309, src/mcp/tools-compare-edits.ts, compare-copies.ts) against the simulated Lightroom. The
// simulated catalog holds copies of the user's own from the start, one with a name much like ours; after every
// failure they, and only they, must still be there, or what stayed must be named in `left_behind`.

import path from "node:path";
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { withCallContext } from "../src/mcp/call-context.js";
import type { LeftBehind } from "../src/mcp/compare-copies.js";
import { DEVELOP_BATCH_DEFS } from "../src/mcp/defs-develop-batch.js";
import { Tools, toToolError, type ToolError } from "../src/mcp/index.js";
import { compareEdits, type CompareArgs, type CompareTiming } from "../src/mcp/tools-compare-edits.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { PreviewService } from "../src/preview/index.js";
import type { LeftOpen } from "../src/session/index.js";
import { REFUSED, addCopy, copied, installCompare, refusal } from "./helpers/compare-sim.js";
import type { FakeHandler } from "./helpers/fake-plugin.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const TIMING: CompareTiming = { now: () => performance.now(), ms: 60_000, writeMs: 150, lateMs: 400, pollMs: 20 };
let tools: Tools;
let users: string[];
let original: string;
beforeEach(() => {
  installCompare(plugin, lr);
  lr.settings["Exposure2012"] = 0;
  users = [addCopy(lr, "Copy 1"), addCopy(lr, "AVG compare 00000000 1")];
  original = JSON.stringify(lr.settings);
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: (ms) => client.waitConnected(ms ?? 2000).then(() => undefined),
  });
});

/** A subject mask as stored; `digest` "": Lightroom has not computed it. */
const aiMask = (digest: string) => [{ CorrectionID: "C", CorrectionMasks: [{ What: "Mask/Image", MaskSubType: 1, ...(digest ? { MaskDigest: digest } : {}) }] }];
const two = [{ label: "bright", settings: { Exposure2012: 1 } }, { label: "dark", settings: { Exposure2012: -1 } }];
const compare = (args: Partial<CompareArgs> = {}, timing: Partial<CompareTiming> = {}): Promise<ToolOutput> =>
  tools.call((ctx, a: CompareArgs) => compareEdits(ctx, a, { ...TIMING, ...timing }), { uuid: lr.uuid, variants: two, ...args });
const fails = (p: Promise<ToolOutput>): Promise<ToolError> => p.then(() => { throw new Error("expected the call to fail"); }, toToolError);
const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
const rows = (out: ToolOutput) => out.json["variants"] as Array<Record<string, unknown>>;
const left = (out: ToolOutput) => (out.json["left_behind"] ?? []) as LeftBehind[];
/** Wrap a handler: `change` gets the real one and how many times it was called before. */
const wrap = (name: string, change: (real: FakeHandler, n: number, p: Record<string, unknown>, id: string) => ReturnType<FakeHandler>): void => {
  const real = plugin.handlers.get(name)!;
  let n = 0;
  plugin.handlers.set(name, (p, id) => change(real, n++, p, id));
};
/** The catalog holds the user's copies and nothing else, the photo is as it was, and only our copies were ever named for removal. */
const onlyTheUsers = (): void => {
  expect([...lr.copies.keys()]).toEqual(users);
  untouched();
};
const untouched = (): void => {
  for (const u of users) expect(lr.copies.has(u)).toBe(true);
  expect(JSON.stringify(lr.settings)).toBe(original);
  for (const p of sent("remove_photos")) for (const u of p["photo_uuids"] as string[]) expect([...users, lr.uuid]).not.toContain(u);
  expect(sent("apply_settings").map((p) => p["photo_uuid"])).not.toContain(lr.uuid);
  // A snapshot on a copy would stay on the photo itself once the copy is removed.
  expect([...sent("create_snapshot"), ...sent("set_develop_settings")]).toEqual([]);
};

describe("lr_compare_edits", () => {
  it("shows the photo now, each variant and the reference, and removes exactly its copies in one call", async () => {
    const reference_path = path.join(tmp, "look.jpg");
    writeFileSync(reference_path, await sharp({ create: { width: 1500, height: 900, channels: 3, background: { r: 200, g: 150, b: 90 } } }).jpeg().toBuffer());
    const out = await compare({ reference_path });
    const names = sent("copy_photo").map((p) => String(p["copy_name"]));
    expect(names[0]).toMatch(/^AVG compare [0-9a-f]{8} 1$/);
    expect(names[1]).toBe(names[0]!.replace(/1$/, "2"));
    expect(rows(out)).toMatchObject([
      { label: "bright", status: "compared", cell: 2, changed: { exposure: { before: 0, after: 1 } }, reference_gap: { "L.p50": { at: expect.any(String) } } },
      { label: "dark", status: "compared", cell: 3, changed: { exposure: { before: 0, after: -1 } } },
    ]);
    const luma = (r: unknown) => (r as { metrics: { luma_percentiles: { p50: number } } }).metrics.luma_percentiles.p50;
    expect(luma(rows(out)[0])).toBeGreaterThan(luma(out.json["now"]));
    expect(luma(rows(out)[1])).toBeLessThan(luma(out.json["now"]));
    expect(out.json).toMatchObject({ now: { cell: 1 }, reference: { cell: 4, width: 1000, height: 600 }, image: { cells: 4 }, selection_restored: true });
    expect(out.json).not.toHaveProperty("left_behind");
    expect((await sharp(out.image!).metadata()).width).toBeLessThanOrEqual(2000);
    expect(sent("remove_photos")).toHaveLength(1);
    expect(sent("remove_photos")[0]!["photo_uuids"]).toHaveLength(2);
    expect(tools.lastRender()).toBeNull();
    onlyTheUsers();
  });

  it("refuses before the first copy: a bad variant, an unfinished AI mask, an old Lightroom, a session, a bad reference, a failed first render", async () => {
    const code = async (args: Partial<CompareArgs> = {}) => (await fails(compare(args))).code;
    expect(await fails(compare({ variants: [two[0]!, { label: "odd", settings: { NotAKey: 1 } }] }))).toMatchObject({ code: "UNKNOWN_PARAMETER", message: expect.stringMatching(/^Variant "odd"/) });
    expect(await code({ variants: [{ label: "x", settings: { Exposure2012: 9 } }] })).toBe("OUT_OF_RANGE");
    for (const bad of ["look.jpg", "\\\\server\\share\\look.jpg", path.join(tmp, "look.png"), path.join(tmp, "missing.jpg")]) expect(await code({ reference_path: bad })).toBe("REFERENCE_UNREADABLE");
    writeFileSync(path.join(tmp, "text.jpg"), "not a picture");
    expect(await code({ reference_path: path.join(tmp, "text.jpg") })).toBe("REFERENCE_UNREADABLE");
    const hello = client.hello()!;
    const old = vi.spyOn(client, "hello").mockReturnValue({ ...hello, lrc_version: "14.2" });
    expect(await code()).toBe("FEATURE_UNAVAILABLE");
    old.mockRestore();
    const open = vi.spyOn(tools.sessionManager()!, "leftOpen").mockReturnValue([{ file: "x", log: { session_id: "S", target: { uuid: lr.uuid }, variants: [], snapshot: { name: "n", id: "i" } } }] as unknown as LeftOpen[]);
    expect(await code()).toBe("SESSION_LEFT_OPEN");
    open.mockRestore();
    lr.exportError = "no";
    expect(await code()).toBe("EXPORT_FAILED");
    lr.exportError = null;
    const { MaskGroupBasedCorrections: had } = lr.settings;
    lr.settings["MaskGroupBasedCorrections"] = aiMask("");
    expect(await code()).toBe("AI_MASK_UNFINISHED");
    expect((await fails(compare({}))).message).toMatch(/lr_update_ai_settings.*lr_begin_session.*"revert".*Do not make virtual copies/); // names the supported way (#324)
    if (had === undefined) delete lr.settings["MaskGroupBasedCorrections"];
    else lr.settings["MaskGroupBasedCorrections"] = had;
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect(await code()).toBe("SESSION_ALREADY_ACTIVE");
    expect(sent("copy_photo")).toEqual([]);
    expect(sent("remove_photos")).toEqual([]);
  });

  it("takes 1-4 variants with different labels", () => {
    const schema = DEVELOP_BATCH_DEFS.find((d) => d.name === "lr_compare_edits")!.schema;
    const v = (label: string) => ({ label, settings: { Exposure2012: 1 } });
    expect(schema.safeParse({ uuid: "A", variants: [v("a"), v("b"), v("c"), v("d")] }).success).toBe(true);
    for (const variants of [[], [v("a"), v("A ")], ["a", "b", "c", "d", "e"].map(v), [{ label: "a", settings: {} }]]) expect(schema.safeParse({ uuid: "A", variants }).success).toBe(false);
  });
});

describe("lr_compare_edits: a copy whose creation is not answered cleanly", () => {
  it("finds a copy that was made without an answer, and starts no further variant", async () => {
    wrap("copy_photo", async (real, n, p, id) => (n === 0 ? real(p, id) : (await real(p, id), "silent" as const)));
    const out = await compare({ variants: [...two, { label: "third", settings: { Contrast2012: 10 } }] });
    expect(rows(out).map((r) => [r["status"], r["code"]])).toEqual([["compared", undefined], ["failed", "BRIDGE_TIMEOUT"], ["not_compared", undefined]]);
    expect(out.json["copies_removed"]).toHaveLength(2);
    expect(out.json).not.toHaveProperty("left_behind");
    onlyTheUsers();
  });

  it("waits for a copy Lightroom makes after the time out", async () => {
    wrap("copy_photo", (_real, _n, p) => {
      setTimeout(() => addCopy(lr, String(p["copy_name"])), 300); // the engine stops waiting at 150 ms
      return "silent" as const;
    });
    const out = await compare();
    expect(out.json["copies_removed"]).toHaveLength(1);
    expect(out.json).not.toHaveProperty("left_behind");
    expect(out.image).toBeUndefined();
    onlyTheUsers();
  });

  it("names a copy that never showed up, by its name, and removes nothing", async () => {
    plugin.handlers.set("copy_photo", () => "silent");
    const out = await compare();
    expect(left(out)).toEqual([expect.objectContaining({ uuid: null, copy_name: sent("copy_photo")[0]!["copy_name"], reason: expect.stringContaining("may still make this copy") })]);
    expect(left(out)[0]!.what_to_do).toContain("lr_search_photos");
    expect(sent("remove_photos")).toEqual([]);
    onlyTheUsers();
  });

  it("says so when the catalog could not be searched", async () => {
    wrap("copy_photo", async (real, _n, p, id) => (await real(p, id), "silent" as const));
    plugin.handlers.set("search_photos", () => refusal("search_failed", "findPhotos: broken"));
    const out = await compare();
    expect(left(out)).toEqual([expect.objectContaining({ uuid: null, copy_name: sent("copy_photo")[0]!["copy_name"], reason: expect.stringContaining("findPhotos: broken") })]);
    untouched();
  });

  it("after an error answer looks once: a copy that was made all the same is removed, the next variant still runs", async () => {
    wrap("copy_photo", async (real, n, p, id) => (n === 0 ? (await real(p, id), refusal("handler_error", "raised after the copy")) : real(p, id)));
    const out = await compare();
    expect(rows(out).map((r) => r["status"])).toEqual(["failed", "compared"]);
    expect(out.json["copies_removed"]).toHaveLength(2);
    expect(out.json).not.toHaveProperty("left_behind");
    onlyTheUsers();
  });

  it("does not remove a photo Lightroom answered with that is not a copy with the name asked for, and names it", async () => {
    plugin.handlers.set("copy_photo", () => copied(lr, users[0]!));
    const out = await compare({ variants: [two[0]!] });
    expect(left(out)).toEqual([expect.objectContaining({ uuid: users[0], copy_name: "Copy 1", reason: expect.stringContaining("was not removed") })]);
    expect(sent("remove_photos")).toEqual([]);
    onlyTheUsers();
  });

  it("never takes the photo itself for the copy, whatever the answer says", async () => {
    plugin.handlers.set("copy_photo", (p) => ({ ok: true, payload: { uuid: lr.uuid, status: "copied", copy: { local_id: 1, uuid: lr.uuid, is_virtual_copy: true, copy_name: p["copy_name"], identity_ok: true } } }));
    expect(rows(await compare({ variants: [two[0]!] }))[0]).toMatchObject({ status: "failed", code: "COPY_FAILED" });
    expect(sent("remove_photos")).toEqual([]);
    onlyTheUsers();
  });
});

describe("lr_compare_edits: a variant that fails after its copy", () => {
  it("a refused setting, a failed render, and a write without an answer: the row says why and every copy is removed", async () => {
    let out = await compare({ variants: [{ label: "refused", settings: { LensManualDistortionAmount: REFUSED } }, two[0]!] });
    expect(rows(out)).toMatchObject([{ status: "not_taken", not_taken: [{ sdk_key: "LensManualDistortionAmount" }] }, { status: "compared", cell: 2 }]);
    onlyTheUsers();

    const render = plugin.handlers.get("export_preview")!;
    wrap("export_preview", (real, n, p, id) => (n === 1 ? refusal("export_failed", "disk full") : real(p, id)));
    out = await compare();
    expect(rows(out)).toMatchObject([{ status: "failed", code: "EXPORT_FAILED" }, { status: "compared" }]);
    onlyTheUsers();
    plugin.handlers.set("export_preview", render);

    plugin.handlers.set("apply_settings", () => "silent");
    out = await compare();
    expect(rows(out)).toMatchObject([{ status: "failed", code: "BRIDGE_TIMEOUT" }, { status: "not_compared" }]);
    expect(out.json).not.toHaveProperty("left_behind");
    onlyTheUsers();
  });

  it("does not compare a copy that did not start from the photo's settings", async () => {
    wrap("copy_photo", async (real, _n, p, id) => {
      const r = await real(p, id);
      [...lr.copies.values()].at(-1)!.settings["Contrast2012"] = 44;
      return r;
    });
    expect(rows(await compare({ variants: [two[0]!] }))[0]).toMatchObject({ status: "failed", code: "COPY_DIFFERS", reason: expect.stringContaining("contrast") });
    expect(sent("apply_settings")).toEqual([]);
    onlyTheUsers();
  });

  it("compares a photo with a finished AI mask, and not a copy whose mask Lightroom changed, before or during its render (#324)", async () => {
    lr.settings["MaskGroupBasedCorrections"] = aiMask("D1");
    original = JSON.stringify(lr.settings);
    expect(rows(await compare()).map((r) => r["status"])).toEqual(["compared", "compared"]);
    onlyTheUsers();
    const newest = () => [...lr.copies.values()].at(-1)!.settings;
    const changed = { status: "failed", code: "COPY_DIFFERS", reason: expect.stringMatching(/masks are not the photo's.*lr_begin_session/) };
    wrap("copy_photo", async (real, n, p, id) => {
      const r = await real(p, id);
      if (n === 0) newest()["MaskGroupBasedCorrections"] = aiMask("D2");
      return r;
    });
    expect(rows(await compare())).toMatchObject([changed, { status: "compared", cell: 2 }]);
    onlyTheUsers();
    wrap("export_preview", async (real, n, p, id) => {
      const r = await real(p, id);
      if (n === 1) newest()["MaskGroupBasedCorrections"] = aiMask("D2");
      return r;
    });
    expect(rows(await compare())).toMatchObject([changed, { status: "compared", cell: 2 }]);
    onlyTheUsers();
  });

  it("cancelled, at each step of the first variant: no later step, and the copy is removed", async () => {
    for (const step of ["copy_photo", "apply_settings", "export_preview"]) {
      const cancel = new AbortController();
      const real = plugin.handlers.get(step)!;
      wrap(step, (r, n, p, id) => {
        if (n === (step === "export_preview" ? 1 : 0)) cancel.abort();
        return r(p, id);
      });
      const before = sent("copy_photo").length;
      const out = await withCallContext({ progressToken: false, signal: cancel.signal }, () => compare());
      expect(sent("copy_photo").length - before, step).toBe(1);
      expect(rows(out)[1], step).toMatchObject({ status: "not_compared", reason: "the call was cancelled" });
      expect(out.json["copies_removed"], step).toHaveLength(1);
      onlyTheUsers();
      plugin.handlers.set(step, real);
    }
  });

  it("time up: starts no further variant and removes the copies it made", async () => {
    let t = 0;
    wrap("copy_photo", (real, _n, p, id) => ((t = 1000), real(p, id)));
    const out = await compare({}, { now: () => t, ms: 500 });
    expect(rows(out).map((r) => r["status"])).toEqual(["compared", "not_compared"]);
    expect(rows(out)[1]!["reason"]).toBe("time was up");
    onlyTheUsers();
  });
});

describe("lr_compare_edits: a removal that fails", () => {
  it("sends a refused removal once more", async () => {
    wrap("remove_photos", (real, n, p, id) => (n === 0 ? refusal("busy", "remove_photos waited 10 s") : real(p, id)));
    expect((await compare()).json).not.toHaveProperty("left_behind");
    expect(sent("remove_photos")).toHaveLength(2);
    onlyTheUsers();
  });

  it("a removal carried out without an answer is seen in the catalog and not sent again", async () => {
    wrap("remove_photos", async (real, _n, p, id) => {
      setTimeout(() => void real(p, id), 250); // the engine stops waiting at 150 ms
      return "silent" as const;
    });
    const out = await compare();
    expect(out.json["copies_removed"]).toHaveLength(2);
    expect(out.json).not.toHaveProperty("left_behind");
    expect(sent("remove_photos")).toHaveLength(1);
    onlyTheUsers();
  });

  it("names every copy that stays, first in the answer, with its uuid, name and what to do", async () => {
    plugin.handlers.set("remove_photos", (p) => ({ ok: true, payload: { status: "failed", reason: "Lightroom may be asking to confirm", removed: [], not_removed: p["photo_uuids"], missing: [] } }));
    const out = await compare();
    const ours = [...lr.copies.keys()].filter((u) => !users.includes(u));
    expect(ours).toHaveLength(2);
    expect(left(out).map((l) => l.uuid)).toEqual(ours);
    expect(left(out)[0]).toMatchObject({ copy_name: lr.copies.get(ours[0]!)!.copy_name, reason: "Lightroom may be asking to confirm", what_to_do: expect.stringContaining(ours[0]!) });
    expect(Object.keys(out.json).indexOf("left_behind")).toBeLessThan(Object.keys(out.json).indexOf("variants"));
    expect(out.json["copies_removed"]).toEqual([]);
    expect(out.image).toBeDefined(); // the comparison itself worked
    expect(sent("remove_photos")).toHaveLength(1); // not repeated under Lightroom's own question
    untouched();
  });

  it("names only the copy that stays when one of two was removed", async () => {
    wrap("remove_photos", (real, _n, p, id) => real({ photo_uuids: (p["photo_uuids"] as string[]).slice(0, 1) }, id));
    const out = await compare();
    expect(out.json["copies_removed"]).toHaveLength(1);
    expect(left(out).map((l) => l.uuid)).toEqual([...lr.copies.keys()].filter((u) => !users.includes(u)));
    untouched();
  });

  it("counts a copy the user already removed as gone", async () => {
    wrap("remove_photos", (real, _n, p, id) => {
      lr.copies.delete((p["photo_uuids"] as string[])[0]!);
      return real(p, id);
    });
    expect((await compare()).json).not.toHaveProperty("left_behind");
    onlyTheUsers();
  });

  it("the connection lost during a write: removes the copies once Lightroom is back", async () => {
    wrap("apply_settings", (real, n, p, id) => (n === 0 ? (plugin.dropEventClient(), "silent" as const) : real(p, id)));
    const out = await compare({}, { lateMs: 3000 });
    expect(rows(out)[0]).toMatchObject({ status: "failed", code: "BRIDGE_DISCONNECTED" });
    expect(out.json).not.toHaveProperty("left_behind");
    onlyTheUsers();
  });

  it("the connection lost for good: every copy is named", async () => {
    wrap("export_preview", (real, n, p, id) => (n === 1 ? (client.stop(), "silent" as const) : real(p, id)));
    const out = await compare();
    expect(left(out)).toHaveLength(1);
    expect(left(out)[0]!.uuid).toBe([...lr.copies.keys()].at(-1));
    expect(out.json["selection_restored"]).toBeNull();
    untouched();
  });
});

it("says when the user's Library filter went off while a copy was made, though the removal then had none to turn on (issue #467)", async () => {
  const filter = (at: number, restored: boolean) => (real: FakeHandler, n: number, p: Record<string, unknown>, id: string) => {
    const r = real(p, id) as { ok: true; payload: object };
    return n === at ? { ...r, payload: { ...r.payload, filter_restored: restored } } : r;
  };
  wrap("copy_photo", filter(0, false));
  expect((await compare()).json).toMatchObject({ filter_restored: false, filter_note: expect.stringContaining("filter bar") });
  wrap("remove_photos", filter(0, true));
  const { json } = await compare();
  expect(json).toMatchObject({ filter_restored: true });
  expect(json).not.toHaveProperty("filter_note");
});

it("says when the photos selected afterwards are not the ones from before", async () => {
  wrap("remove_photos", (real, _n, p, id) => ((lr.selected = users[0]!), real(p, id)));
  expect((await compare()).json).toMatchObject({ selection_restored: false, selection_note: expect.stringContaining("tell the user") });
});
