// lr_audit_exports (issue #401) on copies of one raw photo, four of them edited to stand out by a known amount: are those four
// found, how close do the proposed settings come, and does the scene look even once they are written and exported again.

import fs from "node:fs/promises";
import path from "node:path";
import { measureDelivered } from "../../../metrics/index.js";
import type { Json } from "../../library-check.js";
import { openedSettings } from "../../edit-check.js";
import { exportAll, toTheEnd } from "../export-all.js";
import { RAW } from "../lab.js";
import type { ParityCheck } from "../check.js";

const PLAIN = 7;
/** What each odd copy is off by; `badge`: what it must be found for. */
const ODD = [
  { name: "one stop brighter", ev: 1, mired: 0, tint: 0, badge: "EXP+" },
  { name: "one stop darker", ev: -1, mired: 0, tint: 0, badge: "EXP-" },
  { name: "warmer", ev: 0, mired: -45, tint: 0, badge: "WB-WARM" },
  { name: "more magenta", ev: 0, mired: 0, tint: 30, badge: "WB-MAG" },
] as const;
const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const mired = (kelvin: unknown): number => 1e6 / Number(kelvin);

export const check: ParityCheck = {
  title: "exported files that stand out from their scene are found, and their proposed settings bring them back",
  issues: [401],
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const raw = photo!.uuid;
    const read = async (uuid: string) => kit.map.fromSdk(await kit.lab.settings(uuid)).settings;
    // Lightroom reports no temperature for a raw just imported (run of 2026-12-28), and may give none after this either: then a daylight one.
    await openedSettings(kit, raw);
    const was = await read(raw);
    const number = (name: string, none: number): number => (typeof was[name] === "number" ? was[name] : none);
    kit.finding("start", { exposure: was["exposure"] ?? null, temperature: was["temperature"] ?? null, tint: was["tint"] ?? null });
    const base = { exposure: number("exposure", 0), temperature: number("temperature", 5200), tint: number("tint", 10) };
    // Every copy gets a white balance of its own, so that they differ in nothing but what is meant.
    await kit.lab.apply(raw, await kit.lab.plain(raw, base));
    const plain = [raw];
    for (let i = 1; i < PLAIN; i++) plain.push(await kit.lab.copy(raw, `Plain ${i}`));
    const odd: string[] = [];
    for (const o of ODD) {
      const uuid = await kit.lab.copy(raw, o.name);
      await kit.lab.apply(uuid, await kit.lab.plain(uuid, { exposure: base.exposure + o.ev, temperature: Math.round(1e6 / (mired(base.temperature) + o.mired)), tint: base.tint + o.tint }));
      odd.push(uuid);
    }
    const all = [...plain, ...odd];
    const scene_id = (await toTheEnd(kit, "lr_segment_scenes", { folder: path.dirname(photo!.path) }, "scene_id"))["scene_id"];
    let items: Array<{ uuid: string; settings: Json }> = [];

    await kit.step("the four odd files are found, each for its reason, and no other", async () => {
      const first = path.join(kit.out, "first");
      const failed = await exportAll(kit, all, first);
      // Every file's figures, so that a copy that is not found can be explained.
      const names = (await fs.readdir(first)).filter((n) => /\.jpe?g$/i.test(n)).sort();
      kit.finding("measured", await Promise.all(names.map(async (file) => ({ file, ...(await measureDelivered(path.join(first, file))) }))));
      const j = await toTheEnd(kit, "lr_audit_exports", { scene_id }, "audit_id");
      kit.finding("read_ms", { files: j["files"], timing: j["timing"] });
      const list = rows(j["list"]);
      const of = (uuid: string): Json | undefined => list.find((r) => r["uuid"] === uuid);
      items = list.flatMap((r) => (r["settings"] ? [{ uuid: String(r["uuid"]), settings: r["settings"] as Json }] : []));
      return {
        checks: {
          "all exported": failed.length === 0,
          "all checked": j["checked"] === all.length,
          ...Object.fromEntries(ODD.map((o, i) => [`${o.name}: ${o.badge}`, (of(odd[i]!)?.["badges"] as string[] | undefined)?.includes(o.badge) === true])),
          "no other": list.length === ODD.length,
          "each has settings": items.length === ODD.length,
        },
        detail: j,
      };
    });
    await kit.step("the proposed settings go the right way", async () => {
      const near = items.map(({ uuid, settings }) => {
        const got = (name: string): number | null => {
          const v = settings[kit.map.sdkKey(name) ?? ""];
          return v === undefined ? null : Number(v);
        };
        const off = (v: number | null, from: number): number | null => (v === null ? null : Math.round((v - from) * 100) / 100);
        const kelvin = got("temperature");
        return { name: ODD[odd.indexOf(uuid)]?.name, exposure_off_by: off(got("exposure"), base.exposure), mired_off_by: off(kelvin && mired(kelvin), mired(base.temperature)), tint_off_by: off(got("tint"), base.tint) };
      });
      kit.finding("fix_accuracy", near);
      const better = (name: string, key: "exposure_off_by" | "mired_off_by" | "tint_off_by", before: number): boolean => {
        const v = near.find((n) => n.name === name)?.[key];
        return v !== null && v !== undefined && Math.abs(v) < before;
      };
      return { checks: { brighter: better(ODD[0].name, "exposure_off_by", 1), darker: better(ODD[1].name, "exposure_off_by", 1), warmer: better(ODD[2].name, "mired_off_by", 45), magenta: better(ODD[3].name, "tint_off_by", 30) }, detail: near };
    });
    await kit.step("written after a dry run and exported again, nothing stands out", async () => {
      const dry = await kit.call("lr_set_develop_settings", { items, dry_run: true });
      const wrote = await kit.call("lr_set_develop_settings", { proposal_id: dry["proposal_id"], confirm: true });
      const before = await toTheEnd(kit, "lr_audit_exports", { scene_id }, "audit_id");
      const failed = await exportAll(kit, odd, path.join(kit.out, "again"));
      const after = await toTheEnd(kit, "lr_audit_exports", { scene_id }, "audit_id");
      return {
        checks: {
          "until then no settings are given for the old files": rows(before["list"]).length === ODD.length && rows(before["list"]).every((r) => r["settings"] === undefined && typeof r["no_fix"] === "string"),
          "all exported": failed.length === 0,
          "nothing stands out": after["odd"] === 0 && after["checked"] === all.length,
        },
        detail: { dry, wrote, before, after },
      };
    });
  },
};
