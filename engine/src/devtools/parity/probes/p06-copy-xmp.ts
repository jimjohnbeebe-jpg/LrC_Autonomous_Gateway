// P6 (issue #399): when a photo and its virtual copies are exported as Original, does each get an XMP with its own
// settings, is the photo's own sidecar left alone, and what comes with an AI mask?

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ParityCheck } from "../check.js";
import { addMasks, RAW } from "../lab.js";

const hash = (f: string): string | null => (existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : null);

export const check: ParityCheck = {
  title: "an XMP for each virtual copy exported as Original",
  issues: [399],
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const master = photo!.uuid;
    const own = photo!.path.replace(/\.[^.]+$/, ".xmp");
    const wanted: Array<[string, string, number]> = [["master", master, 0.25]];
    for (const [name, ev] of [["copy A", 1], ["copy B", -1.5]] as const) wanted.push([name, await kit.lab.copy(master, `AVG ${name}`), ev]);
    for (const [, uuid, ev] of wanted) await kit.lab.apply(uuid, { Exposure2012: ev });
    const sky = await addMasks(kit, wanted[2]![1], [{ kind: "sky" }]);
    kit.finding("a sky mask computed on copy B", sky[0]?.computed);
    const before = [hash(photo!.path), hash(own)];
    for (const [name, uuid, ev] of wanted) {
      await kit.step(`${name} exported as Original`, async () => {
        const folder = path.join(kit.out, name.replace(" ", "-"));
        const answer = await kit.call("lr_export_photos", { uuids: [uuid], folder, format: "original" });
        const files = existsSync(folder) ? readdirSync(folder) : [];
        const xmp = files.find((f) => f.toLowerCase().endsWith(".xmp"));
        const text = xmp ? readFileSync(path.join(folder, xmp), "utf8") : "";
        const exposure = /crs:Exposure2012(?:="|>)([-+\d.]+)/.exec(text)?.[1] ?? null;
        kit.finding(name, { files, exposure_in_xmp: exposure, exposure_wanted: ev, copy_name_in_xmp: text.includes("AVG copy"), mask_in_xmp: text.includes("MaskGroupBasedCorrections"), refused: answer["code"] });
        return { checks: { "a file was written": files.length > 0 }, detail: answer };
      });
    }
    await kit.step("all three in one export", async () => {
      const folder = path.join(kit.out, "together");
      const answer = await kit.call("lr_export_photos", { uuids: wanted.map((w) => w[1]), folder, format: "original" });
      const files = existsSync(folder) ? readdirSync(folder).sort() : [];
      const exposures = Object.fromEntries(files.filter((f) => f.endsWith(".xmp")).map((f) => [f, /crs:Exposure2012(?:="|>)([-+\d.]+)/.exec(readFileSync(path.join(folder, f), "utf8"))?.[1] ?? null]));
      kit.finding("together", { files, exposures });
      return { checks: { "files were written": files.length > 0 }, detail: answer };
    });
    kit.finding("the photo's own files are unchanged", { raw: hash(photo!.path) === before[0], sidecar: hash(own) === before[1], sidecar_there: before[1] !== null });
  },
};
