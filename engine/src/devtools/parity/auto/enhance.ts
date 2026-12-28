// Issue #422: Raw Details and Super Resolution on and off, that Super Resolution and Denoise refuse each other and change
// nothing, a JPEG, and what lr_check_print_size makes of the same photo before and with Super Resolution.

import { isDeepStrictEqual } from "node:util";
import { differingSettings } from "../../../params/index.js";
import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";

const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;
const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);

export const check: ParityCheck = {
  title: "Raw Details, Super Resolution, their conflict with Denoise, and print advice",
  issues: [422],
  run: async (kit) => {
    const [raw, jpeg] = (await kit.photos(["20260906-_OZ80005.NEF", "20260907-_OZ80093.jpg"])).map((p) => p.uuid) as [string, string];
    const set = async (uuid: string, option: string, active: boolean) => first(await kit.call("lr_set_enhance", { uuids: [uuid], option, active }));
    const on = (j: Json, option: string) => ((j["enhance"] as Json | undefined)?.["after"] as Json | null | undefined)?.[option];
    const print = (width: number, height: number) => kit.call("lr_check_print_size", { uuid: raw, width, height });
    const denoise = async () => first(await kit.call("lr_apply_denoise", { uuids: [raw], amount: 30 }));
    /** A refusal: skipped, for the reason given, and the stored settings as they were. */
    const refuses = (name: string, ask: () => Promise<Json>, why: RegExp) => kit.step(name, async () => {
      const before = await kit.lab.settings(raw);
      const answer = await ask();
      const now = await kit.lab.settings(raw);
      // By value: as text, equal tables can differ, since Lua lists their keys in no fixed order.
      const settings_changed = Object.fromEntries(differingSettings(before, now).map((k) => [k, { was: before[k] ?? null, is: now[k] ?? null }]));
      return { checks: { "skipped": answer["status"] === "skipped", "it says why": why.test(String(answer["reason"])), "no snapshot was made": answer["snapshot"] === undefined, "the settings are unchanged": Object.keys(settings_changed).length === 0 }, detail: { ...answer, settings_changed } };
    });

    for (const active of [true, false]) {
      await kit.step(`Raw Details ${active ? "on" : "off"}`, async () => {
        const answer = await set(raw, "raw_details", active);
        return { checks: { "applied": answer["status"] === "applied", "the panel shows it": on(answer, "raw_details") === active }, detail: answer };
      });
    }
    let normal: Json = {};
    await kit.step("a print of 60 x 40 in needs Super Resolution or not, by the numbers", async () => {
      normal = await print(60, 40);
      return { checks: { "it is read as off": normal["super_resolution_on"] === false, "there is a verdict": typeof normal["verdict"] === "string" }, detail: normal };
    });
    await kit.step("Super Resolution on", async () => {
      const answer = await set(raw, "super_resolution", true);
      const { before, after } = (answer["pixels"] as { before: Json; after: Json } | undefined) ?? { before: {}, after: {} };
      const doubled = await print(60, 40);
      return {
        checks: { "applied": answer["status"] === "applied", "twice the width": Math.abs(Number(after?.["width"]) / Number(before?.["width"]) - 2) < 0.01, "the print check sees it": doubled["super_resolution_on"] === true, "and twice the pixels per inch": Math.abs(Number(doubled["ppi"]) - 2 * Number(normal["ppi"])) <= 2 },
        detail: { answer, doubled },
      };
    });
    await refuses("Denoise on a photo with Super Resolution", denoise, /Super Resolution is on/);
    await kit.step("Super Resolution off", async () => {
      const answer = await set(raw, "super_resolution", false);
      const again = await print(60, 40);
      return { checks: { "applied": answer["status"] === "applied", "the size is the one from before": same(again["pixels"], normal["pixels"]) }, detail: { answer, again } };
    });
    await kit.step("Denoise", async () => {
      const answer = await denoise();
      return { checks: { "applied": answer["status"] === "applied" }, detail: answer };
    });
    await refuses("Super Resolution on a photo with Denoise", () => set(raw, "super_resolution", true), /Denoise is on/);
    await refuses("Raw Details on a photo with Denoise", () => set(raw, "raw_details", true), /Denoise is on/);
    await kit.step("Raw Details on a JPEG", async () => {
      const answer = await set(jpeg, "raw_details", true);
      kit.finding("a JPEG", answer);
      return { checks: { "not applied, and it says why": ["skipped", "failed"].includes(String(answer["status"])) && String(answer["reason"] ?? "") !== "", "nothing is left on it": on(answer, "raw_details") !== true && answer["put_back"] !== false }, detail: answer };
    });
  },
};
