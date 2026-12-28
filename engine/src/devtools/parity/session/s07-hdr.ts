// Question 7 of the parity test plan (issue #360): the SDR version of an HDR edit, tuned to the edit without HDR.

import { setHdr } from "../../../mcp/tools-hdr.js";
import { openedSettings } from "../../edit-check.js";
import type { ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

export const check: ParityCheck = {
  title: "an HDR photo and its SDR version",
  issues: [360],
  asks: true,
  run: async (kit) => {
    const [raw] = await kit.photos(["20260907-_OZ80093.NEF"]);
    await openedSettings(kit, raw!.uuid);
    await kit.lab.apply(raw!.uuid, { Exposure2012: 0.3, Contrast2012: 15, Highlights2012: -30, Shadows2012: 25 });
    const out = await kit.tools.call(setHdr, { uuids: [raw!.uuid], active: true, match_sdr: true, max_renders: 12 });
    kit.finding("photos", out.json["photos"]);
    if (!out.image) throw new Error("no picture came back");
    showPicture(kit, "hdr-sdr.jpg", out.image);
    await kit.ask('A picture opened with three versions: "without HDR", "HDR on, SDR version as it was" and "SDR version tuned". Does the tuned one keep the look of the first?');
  },
};
