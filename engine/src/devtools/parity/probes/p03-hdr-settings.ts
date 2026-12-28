// P3 (issue #360): which stored settings move when HDR is turned on and off again, on a raw and a JPEG that have an
// edit, a curve and a crop; the range Lightroom gives for each HDR and SDR setting; and whether the picture we measure
// (an sRGB JPEG) moves.

import type { ParityCheck } from "../check.js";
import { imageDiff } from "../../mask-copy-probe.js";
import { JPEG, moved, openInDevelop, RAW } from "../lab.js";

const EDIT = { Exposure2012: 0.5, Highlights2012: -40, Vibrance: 20, ToneCurvePV2012: [0, 0, 64, 50, 192, 205, 255, 255], CropLeft: 0.1, CropRight: 0.9 };
const NAMES = ["HDREditMode", "HDRMaxValue", "SDRBlend", "SDRBrightness", "SDRClarity", "SDRContrast", "SDRHighlights", "SDRShadows", "SDRWhites"];

export const check: ParityCheck = {
  title: "the settings that move when HDR is turned on",
  issues: [360],
  run: async (kit) => {
    const photos = await kit.photos([RAW, JPEG]);
    for (const [i, what] of ["raw", "JPEG"].entries()) {
      const uuid = photos[i]!.uuid;
      await kit.step(`${what}: HDR on, then off`, async () => {
        await openInDevelop(kit, uuid);
        await kit.lab.apply(uuid, EDIT);
        const start = await kit.lab.settings(uuid);
        const before = await kit.lab.render(uuid, `${what}-off`);
        await kit.lab.apply(uuid, { HDREditMode: 1 });
        const on = await kit.lab.settings(uuid);
        kit.finding(`${what}: moved by HDR on`, moved(start, on));
        kit.finding(`${what}: picture with HDR on`, await imageDiff(before, await kit.lab.render(uuid, `${what}-on`)));
        const ranges = await kit.client.request("get_develop_range", { photo_uuid: uuid, params: NAMES.map((n) => ({ name: n, candidates: [n] })) }, { timeoutMs: 60_000 });
        kit.finding(`${what}: ranges with HDR on`, ranges.ranges);
        const sdr: Record<string, unknown> = {};
        for (const n of NAMES.slice(2)) {
          await kit.lab.apply(uuid, { [n]: 30 });
          sdr[n] = (await kit.lab.settings(uuid))[n];
        }
        kit.finding(`${what}: SDR settings written as 30 read back`, sdr);
        kit.finding(`${what}: picture with SDR settings at 30`, await imageDiff(before, await kit.lab.render(uuid, `${what}-sdr30`)));
        await kit.lab.apply(uuid, { HDREditMode: 0 });
        const off = await kit.lab.settings(uuid);
        kit.finding(`${what}: left over after HDR off`, moved(start, off));
        const back = await imageDiff(before, await kit.lab.render(uuid, `${what}-off-again`));
        return { checks: { "HDR reads back on": Number(on["HDREditMode"]) === 1, "HDR reads back off": Number(off["HDREditMode"]) === 0 }, detail: { picture_after_off: back } };
      });
    }
  },
};
