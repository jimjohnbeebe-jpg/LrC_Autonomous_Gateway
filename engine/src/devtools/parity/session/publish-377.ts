import { call, type Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";
import { Skip } from "../check.js";

const RAWS = ["20260907-_OZ80093.NEF", "20260906-_OZ80005.NEF"];
const NAMES = ["AVG one", "AVG two"];
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);

export const check: ParityCheck = {
  title: "one published collection sent, and only that one",
  issues: [377],
  asks: true,
  run: async (kit) => {
    const status = (args: Json): Promise<Json> => call(kit.tools, "lr_get_publish_status", args);
    const publish = (args: Json): Promise<Json> => call(kit.tools, "lr_publish_collection", args);
    const photos = await kit.photos(RAWS);
    kit.say(`Two photos were imported: ${photos.map((p) => p.filename).join(", ")}.`);
    await kit.ask("In Library, Publish Services panel: if Hard Drive says Set Up, click it, choose the Desktop as folder and Save. Is Hard Drive set up?");
    await kit.ask(`Right-click Hard Drive, Create Published Folder, twice: "${NAMES[0]}" and "${NAMES[1]}". Are both there?`);
    await kit.ask("Drag the two imported photos onto each of the two. Does each show 2?");

    const matches: { service: Json; ids: Json[] }[] = [];
    for (const s of rows(await status({}), "services")) {
      const there = rows(await status({ service_id: s["service_id"] }), "collections");
      const found = NAMES.map((n) => there.find((c) => c["path"] === n)).map((c) => ({ service_id: s["service_id"], collection_id: c?.["collection_id"] }));
      if (found.every((f) => f.collection_id !== undefined)) matches.push({ service: s, ids: found });
    }
    // Never a website: exactly one service may have both, and Jim says that it is the Hard Drive one (Greptile, PR #461).
    const [match, second] = matches;
    if (!match || second) throw new Skip(`${second ? "more than one publish service has" : "no publish service has"} both "${NAMES[0]}" and "${NAMES[1]}"`);
    const [one, two] = match.ids as [Json, Json];
    const yes = await kit.ask(`The check will publish "${NAMES[0]}" of the service named "${String(match.service["name"])}". Is that the Hard Drive one?`);
    if (yes !== "y") throw new Skip("the service is not the Hard Drive one");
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
      return {
        checks: {
          "it was shown first": shown["waiting"] === 2 && shown["collection"] === NAMES[0] && before === 2,
          "Lightroom said it was done": done["state"] === "finished",
          "no photo of it waits": done["still_waiting"] === 0 && (await waiting(one)) === 0,
          "the other still waits": (await waiting(two)) === 2,
          "the yes counted once": again["code"] === "PROPOSAL_UNKNOWN",
        },
        detail: { shown, done, again },
      };
    });
    await kit.step("as Jim sees it", async () => {
      const only = await kit.ask(`Did only "${NAMES[0]}" publish (its folder is on the Desktop with 2 files, "${NAMES[1]}" is not)?`);
      const dialog = await kit.ask("Did Lightroom open a dialog while it published?");
      await kit.ask(`Set Publishing back to "Off", right-click and delete "${NAMES[0]}" and "${NAMES[1]}", and delete their folder on the Desktop. Is it done?`);
      kit.finding("a dialog opened", dialog);
      return { checks: { "only that collection": only === "y" }, detail: { only, dialog } };
    });
  },
};
