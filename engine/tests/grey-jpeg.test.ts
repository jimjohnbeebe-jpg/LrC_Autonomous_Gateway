// A JPEG with one grey channel (issue #424): refused with PIPELINE_UNKNOWN before, now edited without white balance and
// profile. The settings are the census JPEG's without the keys Lightroom 16.1 left out of a grey one
// (helpers\lightroom-sim-rendered.ts greySettings; docs\reports\phase11\GREY-JPEG-424.md).

import path from "node:path";
import sharp from "sharp";
import { beforeEach, expect, it } from "vitest";
import { greyJpeg, greySteps } from "../src/devtools/parity/auto/grey-jpeg-424.js";
import { makeKit } from "../src/devtools/parity/kit.js";
import { toToolError } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { greySettings } from "./helpers/lightroom-sim-rendered.js";
import { client, intent, tmp } from "./helpers/session-harness.js";
import { addCopy, clean, lr, map, plugin, sync, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness("rendered");
const quiet = { return_image: "none" } as const;
beforeEach(() => {
  clean();
  lr.settings = greySettings();
});

it("says in the context what the photo does not have", async () => {
  const ctx = (await tools.getActivePhotoContext()).json;
  expect(ctx).toMatchObject({ pipeline: "rendered", white_balance_unit: null, camera_profile: null, grey_note: expect.stringContaining("no white balance and no camera profile") });
  expect(ctx).not.toHaveProperty("settings_error");
});

it("takes a look's tones and leaves its profile, white balance, colour and B&W mixer out", async () => {
  intent("test_grey", {
    profile: { raw: "Adobe Color", rendered: "Color" },
    priors: { exposure: 0.2, saturation: 5, vibrance: 5, "hsl.red.sat": 5 },
    priors_by_pipeline: { raw: {}, rendered: { temperature: 10 } },
  });
  const before = structuredClone(lr.settings);
  const dry = (await tools.beginSession({ intent_id: "test_grey", dry_run: true, ...quiet })).json;
  expect(dry["pass0"]).toMatchObject({ changes: { exposure: 0.2 }, dropped_for_monochrome: expect.arrayContaining(["camera_profile", "temperature", "saturation", "vibrance", "hsl.red.sat"]) });
  const begun = (await tools.beginSession({ intent_id: "test_grey", ...quiet })).json;
  expect(begun["look_left_out"]).toMatch(/camera_profile, .*temperature.*one grey channel/);
  expect(begun["target"]).toMatchObject({ pipeline: "rendered", grey: true, white_balance_unit: null });
  expect(lr.settings).toEqual({ ...before, Exposure2012: 0.2 });
  const session_id = begun["session_id"] as string;
  const out = (await tools.step({ session_id, settings: { contrast: 10, temperature: 5, saturation: 5, camera_profile: "Color", "bw.blue": 5 }, rationale: "test", ...quiet })).json;
  expect(out["applied"]).toEqual([expect.objectContaining({ name: "contrast", after: 10 })]);
  expect(out["refused"]).toEqual([
    expect.objectContaining({ name: "temperature", reason: expect.stringContaining("one grey channel") }),
    expect.objectContaining({ name: "saturation", reason: expect.stringContaining("no colour") }),
    expect.objectContaining({ name: "camera_profile", reason: expect.stringContaining("one grey channel") }),
    expect.objectContaining({ name: "bw.blue", reason: expect.stringContaining("ConvertToGrayscale") }),
  ]);
  const end = (await tools.endSession({ session_id, outcome: "revert" })).json;
  expect(end).toMatchObject({ outcome: "revert", revert: { differing: [] } });
  expect(lr.settings).toEqual(before);
});

it("refuses a profile asked for at begin, before the snapshot", async () => {
  const e = toToolError(await tools.beginSession({ intent_id: "test_plain", profile: "Color", ...quiet }).catch((err: unknown) => err));
  expect(e.code).toBe("GREY_PHOTO");
  expect(lr.snapshots).toHaveLength(0);
});

it("takes a sync's tones, and names what it left out and why", async () => {
  const uuid = addCopy(1);
  const target = lr.copies.get(uuid) as { settings: Record<string, unknown> };
  target.settings = greySettings();
  const out = await sync({ source: { settings: { exposure: 0.4, temperature: 10, camera_profile: "Monochrome", saturation: 10, "bw.blue": 10 } }, targets: { uuids: [uuid] }, adaptive_exposure: false, return_image: "none" });
  expect(out.json["applied"]).toBe(1);
  expect(target.settings).toEqual({ ...greySettings(), Exposure2012: 0.4 });
  expect(JSON.stringify(out.json)).toContain("no white balance and no camera profile");
  expect(JSON.stringify(out.json)).toContain("bw.blue"); // named, not written: no profile turns its mixer on (Greptile, PR #480)
});

it("the Lightroom check draws a JPEG of one channel, and its steps hold on the simulated Lightroom", async () => {
  const colour = path.join(tmp, "colour.jpg");
  await sharp({ create: { width: 300, height: 200, channels: 3, background: "#804020" } }).jpeg().toFile(colour);
  expect((await sharp(await greyJpeg(colour, path.join(tmp, "grey.jpg"))).metadata()).channels).toBe(1);
  const { kit, steps } = makeKit({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), tools }, { root: tmp, out: tmp, fixtures: tmp, say: () => undefined });
  const uuid = (await tools.getActivePhotoContext()).json["uuid"] as string;
  const create = plugin.handlers.get("create_snapshot")!;
  const apply = plugin.handlers.get("apply_settings")!;
  plugin.handlers.set("set_develop_settings", async (p, id) => {
    const snap = (await create({ photo_uuid: uuid, name: p["snapshot_name"] }, id)) as { payload: { snapshot_id: string } };
    // On the photo open in Develop, black and white is not taken [handle: docs\\reports\\phase11\\GREY-JPEG-424.md "Observed"].
    const { ConvertToGrayscale: bw, ...rest } = p["settings"] as Record<string, unknown>;
    const settings = bw === true && lr.selected === uuid ? rest : p["settings"];
    const r = (await apply({ ...p, settings }, id)) as { payload: Record<string, unknown> };
    return { ok: true, payload: { uuid, status: "set", snapshot: { id: snap.payload.snapshot_id, name: String(p["snapshot_name"]) }, ms: 1, read_back: r.payload["read_back"] } };
  });
  await greySteps(kit, uuid, addCopy(1));
  expect(steps.filter((s) => !s.ok).map((s) => [s.step, JSON.stringify(s.detail).slice(0, 700)])).toEqual([]);
});
