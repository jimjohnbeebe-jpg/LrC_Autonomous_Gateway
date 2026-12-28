// GitHub issue #373: lr_remove_people (tools-people.ts) against the simulated Lightroom, with an export that draws a person
// at the right until the removal is stored. The plugin's own part is in plugin\spec\People_spec.lua.

import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { PEOPLE_DEFS } from "../src/mcp/defs-people.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { removePeople, type RemovePeopleArgs } from "../src/mcp/tools-people.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const [W, H] = [600, 400];
/** The person: x 0.7 to 0.8, y 0.4 to 0.8. */
const PERSON = { left: 420, top: 160, width: 60, height: 160 };
const SUBJECT = { label: "the bride", box: { x: 0.2, y: 0.2, w: 0.3, h: 0.7 } };
const BESIDE = { label: "the dog", box: { x: 0.75, y: 0.5, w: 0.2, h: 0.4 } };

let tools: Tools;
let removes = true;
let closed = true;
let nobody = false;
/** A second change, too small to be more than a lone mark in a mask pass's change map: 6 x 6 of 600 x 400, inside one 8 x 8 JPEG block and of the background's color, since color spreads over 16. */
let small = false;
beforeEach(() => {
  removes = true;
  closed = true;
  nobody = false;
  small = false;
  delete lr.settings["Gone"];
  tools = new Tools({
    client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
  plugin.handlers.set("export_preview", async (p, id) => {
    const dir = path.join(lr.previewDir, id);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "x.jpg");
    const person = await sharp({ create: { width: PERSON.width, height: PERSON.height, channels: 3, background: "#803020" } }).png().toBuffer();
    const photo = sharp({ create: { width: W, height: H, channels: 3, background: "#90a0b0" } });
    const dot = await sharp({ create: { width: 6, height: 6, channels: 3, background: "#607080" } }).png().toBuffer();
    if (lr.settings["Gone"] && small) photo.composite([{ input: dot, left: 153, top: 201 }]);
    await (lr.settings["Gone"] ? photo : photo.composite([{ input: person, left: PERSON.left, top: PERSON.top }])).jpeg({ quality: 90 }).toFile(file);
    return { ok: true, payload: { uuid: p["photo_uuid"] ?? lr.uuid, path: file, export_ms: 1 } };
  });
  plugin.handlers.set("remove_people", async (p, id) => {
    const snap = (await plugin.handlers.get("create_snapshot")!({ photo_uuid: p["photo_uuid"], name: p["snapshot_name"] }, id)) as unknown as { payload: { snapshot_id: string } };
    if (removes) lr.settings["Gone"] = true;
    return { ok: true, payload: { uuid: p["photo_uuid"], status: removes ? "applied" : "unchanged", answered: !nobody, nobody, closed, calm: closed, snapshot: { id: snap.payload.snapshot_id, name: p["snapshot_name"] }, read_back: structuredClone(lr.settings), ms: 5 } };
  });
});

const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
const ask = (a: Omit<RemovePeopleArgs, "uuid">): Promise<ToolOutput> => tools.call(removePeople, { uuid: lr.uuid, ...a });
const photo = (out: ToolOutput) => (out.json["photos"] as Array<Record<string, unknown>>)[0]!;
const failure = (out: ToolOutput) => (out.json["failed"] as Array<{ message: string }>)[0]!.message;

describe("lr_remove_people", () => {
  it("removes nothing without the user's yes and the boxes to protect", async () => {
    expect(failure(await ask({ protect: [] }))).toMatch(/confirm: true/);
    expect(failure(await ask({ confirm: true }))).toMatch(/needs protect/);
    expect(sent("remove_people")).toEqual([]);
  });

  it("proves what was altered: where the person stood, and not the subject", async () => {
    const out = await ask({ confirm: true, protect: [SUBJECT] });
    const p = photo(out);
    expect(p).toMatchObject({ status: "applied", protected: { checked: 1, touched: [] }, snapshot: { id: expect.any(String) } });
    const { box } = p["proof"] as { box: { x: number; y: number; w: number; h: number } };
    expect(box.x).toBeCloseTo(0.7, 1);
    expect(box.x + box.w).toBeCloseTo(0.8, 1);
    expect(box.y).toBeCloseTo(0.4, 1);
    expect(p["warning"]).toBeUndefined();
    expect((await sharp(out.image).metadata()).width).toBeGreaterThan(W);
  });

  it("warns when the removal reaches a protected subject, and names only that one", async () => {
    const p = photo(await ask({ confirm: true, protect: [SUBJECT, BESIDE] }));
    expect(p["protected"]).toMatchObject({ checked: 2, touched: [{ label: "the dog" }] });
    expect(p["warning"]).toMatch(/of the box of the dog.*ask whether to keep it/);
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("warns of a small change in a protected box too, beside a large one elsewhere", async () => {
    small = true;
    const child = { label: "the child", box: { x: 0.22, y: 0.45, w: 0.1, h: 0.15 } };
    expect(photo(await ask({ confirm: true, protect: [child] }))["protected"]).toMatchObject({ touched: [{ label: "the child" }] });
  });

  it("renders nothing more, and asks for a restart, when the Remove tool did not close or Lightroom hangs", async () => {
    closed = false;
    const out = await ask({ confirm: true, protect: [] });
    expect(photo(out)).toMatchObject({ status: "applied", restart_lightroom: true, proof: { shown: false }, warning: expect.stringMatching(/restart it.*snapshot puts it back/) });
    expect(sent("export_preview")).toHaveLength(1); // the one before
    expect(out.image).toBeUndefined();
  });

  it("renders the photo before the plugin opens anything, and sends one command for all of it", async () => {
    await ask({ confirm: true, protect: [] });
    expect(plugin.received.map((r) => r.name).filter((n) => /people|export_preview/.test(n))).toEqual(["export_preview", "remove_people", "export_preview"]);
  });

  it("passes on Lightroom's own word that nobody is there, without a put-back", async () => {
    removes = false;
    nobody = true;
    expect(photo(await ask({ confirm: true, protect: [] }))).toMatchObject({ status: "nothing_removed", reason: expect.stringMatching(/^Lightroom says that it found no distracting people/) });
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("says that nobody was removed, with the setting to look at", async () => {
    removes = false;
    const out = await ask({ confirm: true, protect: [] });
    expect(photo(out)).toMatchObject({ status: "nothing_removed", reason: expect.stringMatching(/Enable generative AI features/) });
    expect(out.image).toBeUndefined();
  });
});

it("takes a protected box only inside the picture", () => {
  const schema = PEOPLE_DEFS[0]!.schema;
  const of = (box: object) => schema.safeParse({ uuid: "A", confirm: true, protect: [{ label: "x", box }] }).success;
  expect([of({ x: 0.5, y: 0, w: 0.6, h: 0.5 }), of({ x: 0.8, y: 0, w: 0.20005, h: 0.5 }), of({ x: 0.7, y: 0, w: 0.3, h: 0.5 }), of(SUBJECT.box)]).toEqual([false, false, true, true]);
});
