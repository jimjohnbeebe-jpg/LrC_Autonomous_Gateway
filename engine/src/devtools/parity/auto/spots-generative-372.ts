// Issue #372: what Lightroom takes on a spot it made itself with generative AI, and whether the answers say what then happened.
// THIS CHECK USES ADOBE'S SERVER: Lightroom sends it the part of the picture around the spot [inference: the Remove tool's
// generative AI needs the internet; what exactly goes out is Lightroom's own doing]. The picture is one this check draws, a
// gradient with a dark dot, so nothing of any photo is sent. It asks for generated content up to six times. A generative spot that is only
// written as a setting is no stand-in: Lightroom 16.1 treated one as an ordinary spot (docs\reports\phase11\SPOTS-372.md "Run 5").

import path from "node:path";
import sharp from "sharp";
import type { ParityCheck } from "../check.js";
import { generateSpot, generativeSteps } from "../spot-steps.js";

/** Where the recorded spot lies (0-1), and the dot under it, a little smaller than the spot. */
const DOT = { x: 0.1723, y: 0.3711, r: 0.018 };

/** A drawn landscape of sky and ground, with a dark dot for the spot to remove. */
export async function drawn(to: string, width = 2400, height = 1600): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5f86b8"/><stop offset="0.6" stop-color="#d9d3c4"/><stop offset="0.62" stop-color="#8c7a55"/><stop offset="1" stop-color="#5a4c30"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/><circle cx="${DOT.x * width}" cy="${DOT.y * height}" r="${DOT.r * width}" fill="#22201c"/></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toFile(to);
  return to;
}

export const check: ParityCheck = {
  title: "a spot Lightroom made with generative AI, on a drawn picture (uses Adobe's server): moved, cloned, healed and made an ordinary spot, with answers that fit",
  issues: [372],
  run: async (kit) => {
    const uuid = (await kit.photos([await drawn(path.join(kit.out, "drawn.jpg"))]))[0]!.uuid;
    kit.say("Lightroom asks Adobe's server for generated content, up to six times. The picture was drawn by this check; no photo is sent.");
    await kit.lab.render(uuid, "drawn");
    await generateSpot(kit, uuid); // outside a step: without internet or with generative AI off the check is SKIPPED
    await kit.lab.render(uuid, "generated");
    let fresh = true;
    await generativeSteps(kit, uuid, async () => {
      if (!fresh) await generateSpot(kit, uuid);
      fresh = false;
    });
  },
};
