import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Json } from "../../library-check.js";
import type { Kit, ParityCheck, Photo, Seen } from "../check.js";

const RAW = "20260907-_OZ80093.NEF";
const MASKED = "20260906-_OZ80005";
const EDIT = { exposure: 0.35, contrast: 12, "hsl.orange.sat": -8, "sharpening.amount": 55, "tone_curve.master": [0, 0, 64, 58, 192, 200, 255, 255] };

const row = (j: Json): Json => ((j["photos"] as Json[] | undefined) ?? [])[0] ?? {};
const at = (j: Json, ...keys: string[]): unknown => keys.reduce<unknown>((v, k) => (v as Json | undefined)?.[k], j);
const settingsOf = (j: Json): string[] => ((at(j, "develop", "differences") as Json[] | undefined) ?? []).map((d) => String(d["setting"]));
const hash = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex");
const xmpOf = (raw: string): string => raw.replace(/\.[^.]+$/, ".xmp");
const compare = async (kit: Kit, p: Photo): Promise<Json> => kit.call("lr_read_sidecar", { uuids: [p.uuid] });

/** The edit under Lightroom's own keys, which is what the tool takes. Throws when it was not written: every step after it would look at the wrong photo. */
async function write(kit: Kit, photo: Photo, values: Record<string, number | number[]>): Promise<void> {
  const settings = Object.fromEntries(Object.entries(values).map(([name, v]) => [kit.map.sdkKey(name) ?? name, v]));
  const answer = await kit.call("lr_set_develop_settings", { uuids: [photo.uuid], settings });
  const now = kit.map.fromSdk((await kit.client.request("get_settings", { photo_uuid: photo.uuid })).settings).settings;
  const missed = Object.keys(values).filter((name) => JSON.stringify(now[name]) !== JSON.stringify(values[name]));
  if (missed.length > 0) throw new Error(`the edit was not taken (${missed.join(", ")}): ${JSON.stringify(answer).slice(0, 500)}`);
}

/** The photo is edited and exported as an original: the .xmp that comes with it is Lightroom's own. */
async function exported(kit: Kit, photo: Photo): Promise<{ raw: string; answer: Json }> {
  await write(kit, photo, EDIT);
  const folder = path.join(kit.out, "originals");
  const answer = await kit.call("lr_export_photos", { uuids: [photo.uuid], folder, format: "original" });
  const raw = readdirSync(folder).find((f) => /\.nef$/i.test(f));
  if (raw === undefined) throw new Error(`no raw came out of the export: ${JSON.stringify(answer).slice(0, 500)}`);
  return { raw: path.join(folder, raw), answer };
}

async function readsFile(kit: Kit, raw: string): Promise<Seen> {
  const j = await kit.call("lr_read_sidecar", { files: [raw] });
  const develop = at(row(j), "develop") as Json | undefined;
  return { checks: { "the file's exposure is the edit's": develop?.["exposure"] === EDIT.exposure, "its curve too": JSON.stringify(develop?.["tone_curve.master"]) === JSON.stringify(EDIT["tone_curve.master"]) }, detail: j };
}

export const check: ParityCheck = {
  title: "an .xmp of Lightroom's own, read and compared with the catalog",
  issues: [399],
  run: async (kit) => {
    const [photo] = (await kit.photos([RAW])) as [Photo];
    await kit.step("no .xmp beside the photo", async () => {
      const j = await compare(kit, photo);
      return { checks: { "it says so": row(j)["verdict"] === "no_sidecar" }, detail: j };
    });
    const { raw } = await exported(kit, photo);
    await kit.step("the exported original's .xmp, by its path", () => readsFile(kit, raw));
    const beside = xmpOf(photo.path);
    copyFileSync(xmpOf(raw), beside); // the photo is the check's own copy
    const [before, photoBefore] = [hash(beside), hash(photo.path)];
    await kit.step("beside the photo it was exported from", async () => {
      const j = await compare(kit, photo);
      kit.finding("only in the catalog", at(row(j), "develop", "only_in_catalog"));
      kit.finding("only in the file", at(row(j), "develop", "only_in_file"));
      kit.finding("not compared", at(row(j), "develop", "not_compared"));
      return { checks: { "no Develop setting differs": settingsOf(row(j)).length === 0 && /^same/.test(String(at(row(j), "develop", "verdict"))) }, detail: j };
    });
    await kit.step("after another edit in the catalog", async () => {
      await write(kit, photo, { exposure: -0.6 });
      const j = await compare(kit, photo);
      return { checks: { "exposure alone differs": settingsOf(row(j)).join() === "exposure", "both values are given": JSON.stringify(at(row(j), "develop", "differences")).includes('"in_file":0.35,"in_catalog":-0.6') }, detail: j };
    });
    await kit.step("nothing was written", async () => ({ checks: { "the .xmp is as it was": hash(beside) === before, "the raw too": hash(photo.path) === photoBefore }, detail: { before } }));
    await kit.step("a raw with masks and an .acr", async () => {
      const dir = path.join(kit.out, "masks");
      mkdirSync(dir, { recursive: true });
      for (const end of [".NEF", ".xmp", ".acr"]) copyFileSync(kit.fixture(MASKED + end), path.join(dir, MASKED + end));
      const j = await kit.call("lr_read_sidecar", { files: [path.join(dir, `${MASKED}.NEF`)] });
      return { checks: { "it counts the masks in the .xmp": Number(at(row(j), "develop", "masks")) > 0, "it lists the .acr": at(row(j), "acr", "bytes") !== undefined }, detail: j };
    });
  },
};
