// The steps of `npm run metadata:check` (GitHub issues #352, #359; probe P7 of the parity test plan): GPS altitude and
// direction, and lr_set_iptc's contact, job, content and release fields, on two photos the check draws and imports.
// Three things are answers, not failures: whether nil clears an altitude or a direction, what a new position does to
// them, and which coded fields Lightroom drops or rewords. There the check fails only when a tool says something else
// than what Lightroom then holds. Report: docs\reports\phase11\METADATA-352-359.md.

import { readFileSync } from "node:fs";
import { COPYRIGHT_STATES, EXTENDED_FIELDS, type ExtendedField } from "../library/index.js";
import { call, step, type Json } from "./library-check.js";
import { refusedAs, type PhotoCheck, type PhotoCheckPlan } from "./photo-check.js";

const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const near = (a: unknown, b: number, by: number): boolean => typeof a === "number" && Math.abs(a - b) <= by;

/** Plain text that Lightroom has no reason to change; the other fields hold a code, a date or an age. */
const FREE: readonly ExtendedField[] = [
  "creator_job_title", "creator_address", "creator_city", "creator_state", "creator_postal_code", "creator_country", "creator_phone", "creator_email",
  "job_identifier", "instructions", "credit", "source", "description_writer", "event",
];
const SAMPLE: Partial<Record<ExtendedField, string>> = {
  creator_email: "avg@example.com", date_created: "2005-09-20T15:10:55Z", scene_codes: "011221", subject_codes: "01001000", intellectual_genre: "Feature",
  model_age: "34", minor_model_age: "18 to 20", model_release_status: "MR-NON", property_release_status: "PR-NON",
};
/** Spellings a release status may take: PLUS's code, its address, and words as a panel may show them [inference: the third]. */
const STATUSES = {
  model_release_status: ["MR-NON", "http://ns.useplus.org/ldf/vocab/MR-NON", "None", "MR-UMR", "Unlimited Model Releases"],
  property_release_status: ["PR-NON", "http://ns.useplus.org/ldf/vocab/PR-NON", "None", "PR-UPR", "Unlimited Property Releases"],
} as const;

const read = async (c: PhotoCheck, uuid: string): Promise<Json> => rows(await call(c.tools, "lr_get_metadata", { uuids: [uuid] }), "photos")[0] ?? {};
const gpsOf = (p: Json): Json => ({ position: p["gps"], altitude: p["gps_altitude"], direction: p["gps_direction"] });

async function gpsSteps(c: PhotoCheck): Promise<void> {
  const one = c.photos[0] as string;
  const none = { position: null, altitude: null, direction: null };
  await step(c, "lr_set_gps sets position, altitude and direction, and they read back", async () => {
    const start = gpsOf(await read(c, one));
    const j = await call(c.tools, "lr_set_gps", { uuids: [one], position: { latitude: 47.6, longitude: -122.3 }, altitude: 82.3, direction: 312.23 });
    const now = gpsOf(await read(c, one));
    return { checks: { "none at the start": same(start, none), "nothing failed": rows(j, "failed").length === 0 && rows(j, "photos").length === 1, "altitude held": near(now["altitude"], 82.3, 0.01), "direction held": near(now["direction"], 312.23, 0.001) }, detail: { start, j, now } };
  });
  await step(c, "an altitude alone, below sea level, leaves the rest", async () => {
    const before = gpsOf(await read(c, one));
    const j = await call(c.tools, "lr_set_gps", { uuids: [one], altitude: -12.5 });
    const now = gpsOf(await read(c, one));
    return { checks: { "written": near(now["altitude"], -12.5, 0.01), "position and direction as before": same([now["position"], now["direction"]], [before["position"], before["direction"]]) }, detail: { j, now } };
  });
  await step(c, "a new position says what became of the old altitude and direction", async () => {
    const before = gpsOf(await read(c, one));
    const j = await call(c.tools, "lr_set_gps", { uuids: [one], position: { latitude: 48.5, longitude: 7.7 } });
    const now = gpsOf(await read(c, one));
    const note = String(rows(j, "photos")[0]?.["note"] ?? "");
    const kept = same([before["altitude"], before["direction"]], [now["altitude"], now["direction"]]);
    c.say(`  ANSWER: with a new position Lightroom ${kept ? "keeps" : "changes"} the old altitude and direction`);
    return { checks: { "a note": note !== "", "the note is right": note.includes(kept ? "keeps its altitude" : "Lightroom changed") }, detail: { before, now, note } };
  });
  for (const field of ["altitude", "direction"] as const) {
    await step(c, `clearing the ${field} alone`, async () => {
      const j = await call(c.tools, "lr_set_gps", { uuids: [one], [field]: null });
      const now = gpsOf(await read(c, one));
      const cleared = now[field] === null;
      c.say(`  ANSWER: ${field} can${cleared ? "" : "not"} be cleared`);
      return { checks: { "the tool says what Lightroom holds": rows(j, "failed").length === (cleared ? 0 : 1), "position still there": now["position"] !== null }, detail: { j, now } };
    });
  }
  await step(c, "`before` puts a photo back", async () => {
    await call(c.tools, "lr_set_gps", { uuids: [one], position: { latitude: 10, longitude: 20 }, altitude: 300, direction: 45 });
    const start = gpsOf(await read(c, one));
    const j = await call(c.tools, "lr_set_gps", { uuids: [one], position: { latitude: 11, longitude: 21 }, altitude: 400, direction: 50 });
    const back = await call(c.tools, "lr_set_gps", { uuids: [one], ...(rows(j, "photos")[0]?.["before"] as Json) });
    const now = gpsOf(await read(c, one));
    return { checks: { "nothing failed": rows(back, "failed").length === 0, "as it was": same(now, start) }, detail: { start, j, back, now } };
  });
  await step(c, "clearing the position alone", async () => {
    const j = await call(c.tools, "lr_set_gps", { uuids: [one], position: null });
    const now = gpsOf(await read(c, one));
    c.say(`  ANSWER: without a position the altitude is ${String(now["altitude"])} and the direction ${String(now["direction"])}`);
    return { checks: { "position gone": now["position"] === null, "nothing failed": rows(j, "failed").length === 0 }, detail: { j, now } };
  });
}

/** Writes one field and tells what Lightroom then holds; `agrees`: the tool's answer says the same. */
async function put(c: PhotoCheck, uuid: string, field: ExtendedField, value: string): Promise<{ held: string; agrees: boolean; j: Json }> {
  const j = await call(c.tools, "lr_set_iptc", { uuids: [uuid], [field]: value });
  const held = String((await read(c, uuid))[field] ?? (field === "copyright_status" ? "unknown" : ""));
  return { held, j, agrees: held === value ? rows(j, "photos").length === 1 : String(rows(j, "failed")[0]?.["message"] ?? "").includes(field) };
}

async function iptcSteps(c: PhotoCheck): Promise<void> {
  const two = c.photos[1] as string;
  const fields = EXTENDED_FIELDS.filter((f) => f !== "copyright_status");
  const dropped = new Map<string, string>();
  await step(c, `${fields.length} contact, job, content and release fields, one at a time`, async () => {
    const wrong: unknown[] = [];
    for (const f of fields) {
      const value = SAMPLE[f] ?? `AVG ${f.replaceAll("_", " ")}`;
      const { held, agrees, j } = await put(c, two, f, value);
      if (held !== value) dropped.set(f, held);
      if (!agrees) wrong.push({ f, held, j });
    }
    c.say(`  ANSWER: Lightroom did not keep as written: ${[...dropped].map(([f, held]) => `${f} (holds "${held}")`).join(", ") || "none"}`);
    return { checks: { "the tool names every field not kept, and no other": wrong.length === 0, "every plain text field kept": FREE.every((f) => !dropped.has(f)) }, detail: { dropped: [...dropped], wrong } };
  });
  await step(c, "all of them are in lr_export_metadata's file", async () => {
    const j = await call(c.tools, "lr_export_metadata", { uuids: [two], folder: c.outDir });
    const photo = rows(JSON.parse(readFileSync(String(j["file"]), "utf8")) as Json, "photos")[0] ?? {};
    const lost = fields.filter((f) => !dropped.has(f) && photo[f] === undefined);
    return { checks: { "every field kept is there": lost.length === 0 }, detail: { lost, file: j["file"] } };
  });
  await step(c, "which spelling of a release status Lightroom keeps", async () => {
    const seen: Array<{ field: string; wrote: string; held: string }> = [];
    let agree = true;
    for (const field of ["model_release_status", "property_release_status"] as const) {
      for (const wrote of STATUSES[field]) {
        const { held, agrees } = await put(c, two, field, wrote);
        agree &&= agrees;
        seen.push({ field, wrote, held });
      }
    }
    for (const s of seen) c.say(`  ANSWER: ${s.field} "${s.wrote}" is held as "${s.held}"`);
    return { checks: { "the tool says what Lightroom holds": agree }, detail: seen };
  });
  await step(c, "copyright_status, each value", async () => {
    const seen: Array<{ wrote: string; held: string }> = [];
    let agree = true;
    for (const wrote of ["copyrighted", "public domain", "unknown"] satisfies Array<(typeof COPYRIGHT_STATES)[number]>) {
      const { held, agrees } = await put(c, two, "copyright_status", wrote);
      agree &&= agrees;
      seen.push({ wrote, held });
      c.say(`  ANSWER: copyright_status "${wrote}" is held as "${held}"`);
    }
    return { checks: { "the tool says what Lightroom holds": agree }, detail: seen };
  });
  await step(c, '"" empties every field', async () => {
    const j = await call(c.tools, "lr_set_iptc", { uuids: [two], ...Object.fromEntries(fields.map((f) => [f, ""])) });
    const now = await read(c, two);
    const left = fields.filter((f) => now[f] !== undefined);
    return { checks: { "all empty": left.length === 0 && rows(j, "failed").length === 0 }, detail: { left, j } };
  });
}

export const METADATA_CHECK: PhotoCheckPlan = {
  id: "metadata",
  title: "Metadata check",
  count: 2,
  needs: (client) => refusedAs(client, "set_gps", { photo_uuid: "none", altitude: 1e9 }, /altitude/),
  steps: async (c) => {
    await gpsSteps(c);
    await iptcSteps(c);
  },
};
