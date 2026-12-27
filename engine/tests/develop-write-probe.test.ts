// `npm run develop-write:probe` (engine\src\devtools\develop-write-probe.ts, issue #394) against the simulated
// Lightroom: SAME when both routes leave the same photo, DIFFERENT when the direct write is not taken, does not
// render, or does not survive Develop, FAILED when nothing can be said.

import { mkdtempSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { answerOf, CATALOG, CASES, catalogRefusal, CROP, lines, measure, SETTINGS, type Measured, type Pair, type Rig } from "../src/devtools/develop-write-probe.js";
import { I_KNOW } from "../src/devtools/throwaway.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { addCopy, CATALOG as OPEN, installCompare, openCatalog } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, userDir, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

let rig: Rig;
beforeEach(() => {
  installCompare(plugin, lr);
  openCatalog(client, OPEN);
  const previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  rig = { client, previews, map, tools, out: mkdtempSync(path.join(tmp, "out-")), stamp: "t", say: () => undefined };
});

type Extra = Partial<Omit<Pair, "develop" | "direct">>;
async function run(extra: Extra = {}): Promise<{ all: Measured[]; pair: Pair; error?: unknown }> {
  const pair: Pair = { label: "photo", develop: addCopy(lr, "a"), direct: addCopy(lr, "b"), settings: SETTINGS, ...extra };
  const all: Measured[] = [];
  return measure(rig, [pair], all, 0).then(() => ({ all, pair }), (error: unknown) => ({ all, pair, error }));
}
const writes = () => plugin.received.filter((r) => r.name === "set_develop_settings" || r.name === "set_approved_settings");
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

const extra = (c: (typeof CASES)[number]): Extra => ({ ...c });
it.each(CASES.filter((c) => c.state !== "sky").map((c) => [c.label, c] as const))("answers SAME on the case %s, the tool writing directly and the other route through Develop with the same table", async (_label, c) => {
  if (c.file.endsWith("jpg")) lr.useRendered();
  const { all, pair, error } = await run(extra(c));
  expect(error).toBeUndefined();
  expect(all[0]).toMatchObject({ invalid: [], other_keys: [] });
  expect(answerOf(all, 1)).toBe("SAME");
  expect(answerOf(all, 2)).toBe("FAILED"); // stopped before the second photo
  const [direct, develop] = writes();
  expect(writes()).toHaveLength(2);
  expect([direct!.name, direct!.payload["photo_uuid"], direct!.payload["direct"]]).toEqual([c.approved ? "set_approved_settings" : "set_develop_settings", pair.direct, true]);
  expect([develop!.name, develop!.payload["photo_uuid"], develop!.payload["direct"]]).toEqual(["set_develop_settings", pair.develop, undefined]);
  expect(develop!.payload["settings"]).toEqual(direct!.payload["settings"]);
  expect(plugin.received.find((r) => r.name === "apply_settings")!.payload["settings"]).toEqual(c.state === "hdr" ? { ...CROP, HDREditMode: 1 } : CROP);
  expect(lines(all).at(-1)).toMatch(/^time +[a-z]+: through Develop \d+\.\d s, directly \d+\.\d s$/);
});

it("answers DIFFERENT when Lightroom changes a value or the crop once the photo is open in Develop", async () => {
  after("select_photo", (s) => Object.assign(s, { Vibrance: 0, CropLeft: 0 }));
  const { all } = await run();
  expect(different(all)).toEqual(["values and crop after it was opened in Develop"]);
  expect(all[0]!.compared.at(-2)!.detail).toMatchObject([{ sdk_key: "Vibrance" }, { sdk_key: "CropLeft" }]);
  expect(answerOf(all, 1)).toBe("DIFFERENT");
});

it("answers DIFFERENT when the direct write renders otherwise, and names a setting nobody wrote", async () => {
  after("set_develop_settings", (s, p) => void (p["direct"] === true && (s["Whites2012"] = -80)));
  const { all } = await run();
  expect(different(all)).toEqual(["picture, before that photo is opened in Develop", "picture after it was opened in Develop"]);
  expect(all[0]!.other_keys).toEqual(["Whites2012"]);
  expect(answerOf(all, 1)).toBe("DIFFERENT");
});

it("says which route lost the crop", async () => {
  after("set_develop_settings", (s, p) => void (p["direct"] !== true && Object.assign(s, { CropLeft: 0 })));
  const { all } = await run();
  expect(all[0]!.compared[0]).toMatchObject({ what: "values and crop stored through Develop", same: false, detail: [{ sdk_key: "CropLeft" }] });
  expect(answerOf(all, 1)).toBe("DIFFERENT");
});

it("answers FAILED when the two files differ before any write, or the photo does not stay open in Develop", async () => {
  let crops = 0;
  after("apply_settings", (s) => void (crops++ === 0 && (s["Exposure2012"] = 3)));
  const unlike = await run();
  expect(unlike.all[0]!.invalid).toContain("the two files do not render alike before any write");
  expect(answerOf(unlike.all, 1)).toBe("FAILED");
  after("select_photo", () => void (lr.selected = ""));
  const moved = await run();
  expect(moved.error).toBeDefined();
  expect(answerOf(moved.all, 1)).toBe("FAILED");
});

it("answers FAILED when a write fails, the plugin is an older one, or the photo was open already", async () => {
  const selection = plugin.handlers.get("get_selection")!;
  plugin.handlers.set("get_selection", (p, id) => {
    lr.selected = [...lr.copies.keys()].at(-1)!;
    return selection(p, id);
  });
  const open = await run();
  expect(open.all[0]!.invalid).toEqual([expect.stringMatching(/directly was the active one/)]);
  expect(answerOf(open.all, 1)).toBe("FAILED");
  const write = plugin.handlers.get("set_develop_settings")!;
  plugin.handlers.set("set_develop_settings", (p, id) => write({ ...p, direct: undefined }, id));
  expect(String((await run()).error)).toMatch(/Reload Plug-in/);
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
