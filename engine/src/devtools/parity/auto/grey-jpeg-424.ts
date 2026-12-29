// Issue #424, point 3: a JPEG with one grey channel, which has no white balance and no profile and was refused with
// PIPELINE_UNKNOWN (docs\reports\phase11\GREY-JPEG-424.md). It is edited with lr_set_develop_settings and in a session;
// a temperature and a profile are refused with the reason, and nothing is written for them.

import path from "node:path";
import sharp from "sharp";
import { differingSettings } from "../../../params/index.js";
import { difference } from "../../import-files-check.js";
import type { Json } from "../../library-check.js";
import type { Kit, ParityCheck } from "../check.js";
import { JPEG } from "../lab.js";

/** At least this much apart (0 to 255) is another picture [inference]. */
const SEEN = 0.5;
const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** `file` as a JPEG with one grey channel. */
export async function greyJpeg(file: string, to: string): Promise<string> {
  await sharp(file).resize(2048, 2048, { fit: "inside", withoutEnlargement: true }).toColourspace("b-w").jpeg({ quality: 92 }).toFile(to);
  const { channels } = await sharp(to).metadata();
  if (channels !== 1) throw new Error(`the drawn JPEG has ${channels} channels, not 1`);
  return to;
}

/** The steps on one grey photo in the catalog; `other`: a photo to open in its place. */
export async function greySteps(kit: Kit, uuid: string, other: string): Promise<void> {
  const sdk = () => kit.lab.settings(uuid);
  const open = (photo: string) => kit.client.request("select_photo", { uuid: photo, in_develop: true }, { timeoutMs: 60_000 });
  const set = (settings: Json): Promise<Json> => kit.call("lr_set_develop_settings", { uuids: [uuid], settings });

  await kit.step("it is read as a rendered photo without white balance and profile", async () => {
    const raw = await sdk();
    const view = kit.map.fromSdk(raw);
    return { checks: { rendered: view.pipeline === "rendered", grey: view.grey, "exposure is read": typeof view.settings["exposure"] === "number" }, detail: { keys: Object.keys(raw).length, settings: view.settings } };
  });

  await kit.step("lr_set_develop_settings: exposure and saturation", async () => {
    const before = await kit.lab.render(uuid, "before");
    const answer = await set({ Exposure2012: 0.5, Saturation: 20 });
    const now = await sdk();
    const apart = await difference(before, await kit.lab.render(uuid, "exposure"));
    return { checks: { "exposure reads back": now["Exposure2012"] === 0.5, "saturation reads back": now["Saturation"] === 20, "the picture changed": apart >= SEEN }, detail: { answer, apart } };
  });

  await kit.step("lr_set_develop_settings: vibrance", async () => {
    const answer = await set({ Vibrance: 10 });
    return { checks: { "vibrance reads back": (await sdk())["Vibrance"] === 10 }, detail: answer };
  });

  await kit.step("a temperature is refused, with the reason", async () => {
    const before = await sdk();
    const answer = await set({ IncrementalTemperature: 10 });
    const now = await sdk();
    return { checks: { "it says why": /GREY_PHOTO/.test(JSON.stringify(answer)), "nothing was written": differingSettings(before, now).length === 0 }, detail: { answer, changed: differingSettings(before, now) } };
  });

  await kit.step("a session: contrast is set, a temperature and a profile are refused, and it is put back", async () => {
    await open(uuid);
    const before = kit.map.fromSdk(await sdk()).settings;
    const begun = await kit.call("lr_begin_session", { max_passes: 1, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const session_id = begun["session_id"];
    if (typeof session_id !== "string") return { checks: { "the session began": false }, detail: begun };
    let step: Json = {};
    let after: Json = {};
    let end: Json = {};
    try {
      step = await kit.call("lr_step", { session_id, settings: { contrast: 20, temperature: 10, camera_profile: "Monochrome" }, rationale: "parity:auto", return_image: "none" });
      after = kit.map.fromSdk(await sdk()).settings;
    } finally {
      end = await kit.call("lr_end_session", { session_id, outcome: "revert" });
    }
    const left = differingSettings(before, kit.map.fromSdk(await sdk()).settings);
    return {
      checks: {
        "contrast is on": after["contrast"] === Number(before["contrast"] ?? 0) + 20,
        "both are refused": ["temperature", "camera_profile"].every((n) => rows(step["refused"]).some((r) => r["name"] === n)),
        "put back": left.length === 0,
      },
      detail: { target: begun["target"], step, end, left },
    };
  });

  // The session left it open in Develop, where Lightroom 16.1 refused black and white on it [handle: GREY-JPEG-424.md "Observed"].
  await kit.step("black and white while the photo is open in Develop: not taken, with the way round it", async () => {
    await open(uuid);
    const before = await sdk();
    const answer = await set({ ConvertToGrayscale: true });
    const now = await sdk();
    return { checks: { "it says what helps": /not_taken/.test(JSON.stringify(answer)) && /open another photo first/.test(JSON.stringify(answer)), "put back": differingSettings(before, now).length === 0 }, detail: answer };
  });

  await kit.step("black and white with another photo open: on, with its mixer, and off again", async () => {
    await open(other);
    const on = await set({ ConvertToGrayscale: true });
    const mixer = await set({ GrayMixerBlue: 10 });
    const bw = await sdk();
    const off = await set({ ConvertToGrayscale: false });
    const now = await sdk();
    return {
      checks: { "it is on": bw["ConvertToGrayscale"] === true, "the mixer reads back": bw["GrayMixerBlue"] === 10, "it is off": now["ConvertToGrayscale"] === false, "still read as grey": kit.map.fromSdk(now).grey },
      detail: { on, mixer, off },
    };
  });
}

export const check: ParityCheck = {
  title: "a JPEG with one grey channel is edited, and what it does not have is refused",
  issues: [424],
  run: async (kit) => {
    const file = kit.fixture(JPEG);
    const [grey, colour] = await kit.photos([await greyJpeg(file, path.join(kit.out, "grey.jpg")), file]);
    await greySteps(kit, grey!.uuid, colour!.uuid);
  },
};
