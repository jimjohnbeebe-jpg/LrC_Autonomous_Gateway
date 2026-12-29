import { call, type Json } from "../../library-check.js";
import { Skip, type Kit, type ParityCheck } from "../check.js";
import { spike } from "../lab.js";

const RAWS = ["20260907-_OZ80093.NEF", "20260906-_OZ80005.NEF"];
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);

export const check: ParityCheck = {
  title: "one published collection sent, and only that one",
  issues: [377],
  asks: true,
  run: async (kit) => {
    const status = (args: Json): Promise<Json> => call(kit.tools, "lr_get_publish_status", args);
    const publish = (args: Json): Promise<Json> => call(kit.tools, "lr_publish_collection", args);
    const photos = await kit.photos(RAWS);
    await kit.ask("In Library, Publish Services panel: if Hard Drive says Set Up, click it, choose the Desktop as folder and Save. Is Hard Drive set up?");
    // New names each time, so that a folder of an earlier run on the Desktop is not taken for this one's.
    const stamp = new Date().toISOString().slice(11, 19).replaceAll(":", "");
    const names = [`AVG one ${stamp}`, `AVG two ${stamp}`] as const;
    // Never a website: the plugin makes the folders in Adobe's own Hard Drive service only.
    const made = await spike(kit, "publish_folders", { names, uuids: photos.map((p) => p.uuid) });
    const ids = made["collection_ids"];
    if (!Array.isArray(ids) || ids.length !== 2) {
      await spike(kit, "publish_drop");
      throw new Skip(`the two published folders could not be made: ${String(made["error"])}`);
    }
    const [one, two] = [0, 1].map((i): Json => ({ service_id: made["service_id"], collection_id: ids[i] as unknown })) as [Json, Json];
    try {
      await steps(kit, { status, publish, names, one, two });
    } finally {
      kit.finding("the folders deleted", await spike(kit, "publish_drop"));
    }
  },
};

type Folders = { status: (args: Json) => Promise<Json>; publish: (args: Json) => Promise<Json>; names: readonly [string, string]; one: Json; two: Json };
async function steps(kit: Kit, { status, publish, names, one, two }: Folders): Promise<void> {
  const waiting = async (id: Json): Promise<number> => rows(await status(id), "photos").filter((p) => p["status"] !== "unchanged").length;

  await kit.step("nothing goes while publishing is off", async () => {
    await kit.ask('In File > Plug-in Manager, LrC-AVG, set Publishing to "Off" and click Done. Is it done?');
    const off = await publish(one);
    return { checks: { refused: off["code"] === "PUBLISHING_OFF", "both still wait": (await waiting(one)) === 2 && (await waiting(two)) === 2 }, detail: off };
  });
  await kit.step("one collection is published", async () => {
    await kit.ask('Set Publishing to "Ask me for each collection" and click Done. Is it done?');
    const shown = await publish(one);
    const before = await waiting(one);
    const done = await publish({ proposal_id: shown["proposal_id"], confirm: true });
    const again = await publish({ proposal_id: shown["proposal_id"], confirm: true });
    // What Lightroom says of a published photo, which no run has seen yet.
    kit.finding("the photos after the publish", rows(await status(one), "photos"));
    return {
      checks: {
        "it was shown first": shown["waiting"] === 2 && shown["collection"] === names[0] && before === 2,
        "Lightroom said it was done": done["state"] === "finished",
        "no photo of it waits": done["still_waiting"] === 0 && (await waiting(one)) === 0,
        "the other still waits": (await waiting(two)) === 2,
        "the yes counted once": again["code"] === "PROPOSAL_UNKNOWN",
      },
      detail: { shown, done, again },
    };
  });
  await kit.step("as Jim sees it", async () => {
    const only = await kit.ask(`Did only "${names[0]}" publish (its folder is on the Desktop with 2 files, "${names[1]}" is not)?`);
    const dialog = await kit.ask("Did Lightroom open a dialog while it published?");
    await kit.ask(`Set Publishing back to "Off" and click Done, then delete the folder "${names[0]}" on the Desktop. Is it done?`);
    kit.finding("a dialog opened", dialog);
    return { checks: { "only that collection": only === "y" }, detail: { only, dialog } };
  });
}
