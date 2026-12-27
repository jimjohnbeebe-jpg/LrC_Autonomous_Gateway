// `npm run develop-write:probe` (engine\src\devtools\develop-write-probe.ts, issue #394) against the simulated
// Lightroom: SAME when both routes leave the same photo, DIFFERENT when the write by uuid is not taken, does not
// render, or does not survive Develop, FAILED when nothing can be said.

import { mkdtempSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { answerOf, CATALOG, catalogRefusal, CROP, JPEG_SETTINGS, lines, measure, RAW_SETTINGS, type Measured, type Rig } from "../src/devtools/develop-write-probe.js";
import { I_KNOW } from "../src/devtools/throwaway.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { addCopy, installCompare } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, userDir, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

let rig: Rig;
beforeEach(() => {
  installCompare(plugin, lr);
  const previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  rig = { client, previews, map, tools, out: mkdtempSync(path.join(tmp, "out-")), stamp: "t", say: () => undefined };
});

async function run(settings: typeof RAW_SETTINGS | typeof JPEG_SETTINGS = RAW_SETTINGS): Promise<{ all: Measured[]; error?: unknown }> {
  const pair = { label: "photo", develop: addCopy(lr, "a"), byUuid: addCopy(lr, "b"), settings };
  const all: Measured[] = [];
  return measure(rig, [pair], all, 0).then(() => ({ all }), (error: unknown) => ({ all, error }));
}
const different = (all: Measured[]): string[] => all.flatMap((m) => m.compared.filter((c) => !c.same).map((c) => c.what));
/** `change` on the photo a command names, after the command. */
function after(name: string, change: (settings: Record<string, unknown>, p: Record<string, unknown>) => void): void {
  const real = plugin.handlers.get(name)!;
  plugin.handlers.set(name, async (p, id) => {
    const reply = await real(p, id);
    change(lr.settingsOf(String(p["photo_uuid"] ?? p["uuid"])), p);
    return reply;
  });
}

it.each(["raw", "rendered"])("answers SAME on a %s photo, and sends both routes the same table", async (pipeline) => {
  if (pipeline === "rendered") lr.useRendered();
  const { all, error } = await run(pipeline === "raw" ? RAW_SETTINGS : JPEG_SETTINGS);
  expect(error).toBeUndefined();
  expect(all[0]).toMatchObject({ invalid: [], other_keys: [] });
  expect(answerOf(all, 1)).toBe("SAME");
  expect(answerOf(all, 2)).toBe("FAILED"); // stopped before the second photo
  const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload["settings"]);
  const [crop, , byUuid] = sent("apply_settings") as [object, object, object];
  expect(crop).toEqual(CROP);
  expect(sent("set_develop_settings")).toEqual([byUuid]);
  expect(byUuid).toMatchObject({ WhiteBalance: "Custom", PerspectiveVertical: -10 });
  expect(lines(all).at(-1)).toMatch(/^time +photo: today's route \d+\.\d s, by uuid \d+\.\d s$/);
});

it("answers DIFFERENT when Lightroom changes a value or the crop once the photo is open in Develop", async () => {
  after("select_photo", (s) => Object.assign(s, { DefringePurpleAmount: 0, CropLeft: 0 }));
  const { all } = await run();
  expect(different(all)).toEqual(["values and crop after it was opened in Develop"]);
  expect(all[0]!.compared.at(-2)!.detail).toMatchObject([{ sdk_key: "DefringePurpleAmount" }, { sdk_key: "CropLeft" }]);
  expect(answerOf(all, 1)).toBe("DIFFERENT");
});

it("answers DIFFERENT when the write by uuid renders otherwise, and names a setting nobody wrote", async () => {
  after("apply_settings", (s, p) => void (String(p["history_name"]).endsWith("probe") && (s["Whites2012"] = -80)));
  const { all } = await run();
  expect(different(all)).toEqual(["picture, before that photo is opened in Develop", "picture after it was opened in Develop"]);
  expect(all[0]!.other_keys).toEqual(["Whites2012"]);
  expect(answerOf(all, 1)).toBe("DIFFERENT");
});

it("answers DIFFERENT when the write by uuid is not taken, and says which route lost the crop", async () => {
  const write = plugin.handlers.get("apply_settings")!;
  plugin.handlers.set("apply_settings", (p, id) => write({ ...p, settings: { ...(p["settings"] as object), Vibrance: 0 } }, id));
  expect(different((await run()).all)).toContain("values and crop stored by uuid");
  plugin.handlers.set("apply_settings", write);
  after("set_develop_settings", (s) => Object.assign(s, { CropLeft: 0 }));
  const { all } = await run();
  expect(all[0]!.compared[0]).toMatchObject({ what: "values and crop stored by today's route", same: false, detail: [{ sdk_key: "CropLeft" }] });
  expect(answerOf(all, 1)).toBe("DIFFERENT");
});

it("snapshots the photo it writes by uuid, before the write", async () => {
  await run();
  const names = plugin.received.map((r) => r.name);
  expect(names.indexOf("create_snapshot")).toBeGreaterThan(0);
  expect(names.indexOf("create_snapshot")).toBeLessThan(names.indexOf("apply_settings", names.indexOf("apply_settings", names.indexOf("apply_settings") + 1) + 1));
});

it("answers FAILED when the two files differ before any write, or the photo does not stay open in Develop", async () => {
  let crops = 0;
  after("apply_settings", (s, p) => void (String(p["history_name"]).endsWith("crop") && crops++ === 0 && (s["Exposure2012"] = 3)));
  const unlike = await run();
  expect(unlike.all[0]!.invalid).toContain("the two files do not render alike before any write");
  expect(answerOf(unlike.all, 1)).toBe("FAILED");
  after("select_photo", () => void (lr.selected = ""));
  const moved = await run();
  expect(moved.error).toBeDefined();
  expect(answerOf(moved.all, 1)).toBe("FAILED");
});

it("answers FAILED when today's route does not write or the photo was open already", async () => {
  const selection = plugin.handlers.get("get_selection")!;
  plugin.handlers.set("get_selection", (p, id) => {
    lr.selected = [...lr.copies.keys()].at(-1)!;
    return selection(p, id);
  });
  const open = await run();
  expect(open.all[0]!.invalid).toEqual([expect.stringMatching(/active one/)]);
  expect(answerOf(open.all, 1)).toBe("FAILED");
  plugin.handlers.set("set_develop_settings", () => ({ ok: false, error: { code: "busy", message: "no", recoverable: true } }));
  const refused = await run();
  expect(String(refused.error)).toMatch(/did not write/);
  expect(answerOf(refused.all, 1)).toBe("FAILED");
});

it("refuses every catalog but the checks catalog, --i-know or not", () => {
  process.argv.push(I_KNOW);
  try {
    expect(catalogRefusal("G:\\Media\\Main.lrcat")).toMatch(/Main\.lrcat.*LrC-AVG-Checks-16\.lrcat.*Nothing was written/);
    expect(catalogRefusal(undefined)).toMatch(/Reload Plug-in/);
    // Marked on Jim's machine, not on CI: either way not refused for its name.
    expect(catalogRefusal(path.win32.normalize(CATALOG).toUpperCase()) ?? "is not marked").toMatch(/is not marked/);
  } finally {
    process.argv.pop();
  }
});
