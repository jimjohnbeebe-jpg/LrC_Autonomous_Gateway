// The steps of `npm run audit:check -- --marks` (GitHub issue #404, first slice): lr_set_rating, lr_set_flag and
// lr_set_color_label with protection_mode fill_empty_fields on photos the check draws and imports itself. The CLI
// (audit-check-cli.ts) connects, imports and removes them. Report: docs\reports\phase11\MARKS-404.md.

import { writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { call, step, type Json, type StepLog } from "./library-check.js";
import { newest } from "./write-status-check.js";

export type MarksCheck = StepLog & {
  photos: { marked: string; fresh: string; custom: string };
  /** Sends a plain rating of 5 and a fill_empty_fields rating of 2 for this photo at once, and waits for both. */
  race: (uuid: string) => Promise<void>;
};

const ROUNDS = 10;
/** A label text outside every color label set; that Lightroom takes xmp:Label over at import is [unverified] until the run: the step names it. */
const LABEL_XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Label="AVG custom label"/></rdf:RDF></x:xmpmeta>`;
export const MARK_PHOTOS = ["marked.JPG", "fresh.JPG", "custom.JPG"] as const;

/** Draws the three photos into `dir`, their names after `prefix`. */
export async function drawMarkPhotos(dir: string, prefix: string): Promise<void> {
  for (const [i, name] of MARK_PHOTOS.entries()) {
    const image = sharp({ create: { width: 900, height: 600, channels: 3, background: ["#a05030", "#3050a0", "#50a030"][i] as string } });
    writeFileSync(path.join(dir, prefix + name), await (name === "custom.JPG" ? image.withXmp(LABEL_XMP) : image).jpeg().toBuffer());
  }
}

const FIELDS = [
  { tool: "lr_set_rating", arg: "rating", mine: 5, fill: 2 },
  { tool: "lr_set_flag", arg: "flag", mine: "reject", fill: "pick" },
  { tool: "lr_set_color_label", arg: "label", mine: "blue", fill: "red" },
] as const;
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function runMarksSteps(c: MarksCheck): Promise<void> {
  const { marked, fresh, custom } = c.photos;
  const mode = { protection_mode: "fill_empty_fields" };
  const held = async (uuid: string, field: string): Promise<unknown> => rows(await call(c.tools, "lr_get_metadata", { uuids: [uuid] }), "photos")[0]?.[field];
  for (const f of FIELDS) {
    await step(c, `${f.tool} with fill_empty_fields`, async () => {
      const before = await call(c.tools, f.tool, { uuids: [marked], [f.arg]: f.mine });
      const j = await call(c.tools, f.tool, { uuids: [marked, fresh], [f.arg]: f.fill, ...mode });
      const s = await newest(c);
      const now = [await held(marked, f.arg), await held(fresh, f.arg)];
      return {
        checks: {
          "the marked photo is passed over": same(rows(j, "passed_over").map((p) => [p["uuid"], p["current"]]), [[marked, f.mine]]),
          "the photo without a mark is written": same(rows(j, "photos").map((p) => [p["uuid"], p["after"], p["changed"]]), [[fresh, f.fill, true]]),
          "Lightroom holds both": same(now, [f.mine, f.fill]),
          "lr_get_write_status tells the same": same([s["done"], s["passed_over"], s["failed"]], [[fresh], [marked], []]),
        },
        detail: { before, j, s, now },
      };
    });
  }
  await step(c, "a custom colour label counts as marked", async () => {
    const start = await held(custom, "label");
    const j = await call(c.tools, "lr_set_color_label", { uuids: [custom], label: "red", ...mode });
    const now = await held(custom, "label");
    return { checks: { "the check's photo came in with a custom label": start === "white", "passed over": rows(j, "passed_over")[0]?.["uuid"] === custom, "label unchanged": now === start }, detail: { start, j, now } };
  });
  await step(c, `a rating set at the same moment is kept, ${ROUNDS} times`, async () => {
    const ended: unknown[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      await call(c.tools, "lr_set_rating", { uuids: [fresh], rating: 0 });
      await c.race(fresh);
      ended.push(await held(fresh, "rating"));
    }
    return { checks: { "always the plain rating": ended.every((r) => r === 5) }, detail: { ended } };
  });
  await step(c, "without the mode a mark is replaced, as before", async () => {
    const j = await call(c.tools, "lr_set_rating", { uuids: [marked], rating: 1 });
    return { checks: { "written": rows(j, "photos")[0]?.["after"] === 1 && !("passed_over" in j), "Lightroom holds it": (await held(marked, "rating")) === 1 }, detail: { j } };
  });
}
