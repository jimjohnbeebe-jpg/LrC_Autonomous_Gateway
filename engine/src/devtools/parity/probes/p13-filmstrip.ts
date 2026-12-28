// P13 (issues #370, #375): does catalog:getMultipleSelectedOrAllPhotos() leave out what the Library filter hides, and is the
// filter read and put back? Four JPEGs of our own are open as a folder, two of them rated.

import type { ParityCheck } from "../check.js";
import { JPEG, spike } from "../lab.js";

export const check: ParityCheck = {
  title: "whether the filmstrip list leaves out filtered photos",
  issues: [370, 375],
  run: async (kit) => {
    const photos = await kit.photos([JPEG, JPEG, JPEG, JPEG]);
    const uuids = photos.map((p) => p.uuid);
    for (const u of uuids.slice(0, 2)) await kit.client.request("set_rating", { photo_uuid: u, rating: 4 }, { timeoutMs: 60_000 });
    const copy = await kit.lab.copy(uuids[2]!, "AVG filmstrip");
    const letters = (list: unknown): string[] => (Array.isArray(list) ? list : []).map((u) => (u === copy ? "copy" : uuids.includes(String(u)) ? `photo ${uuids.indexOf(String(u)) + 1}` : "another")).sort();
    const visible = async (): Promise<unknown> => {
      const v = await spike(kit, "visible");
      return v["error"] ? v : { count: v["count"], ours: letters(v["uuids"]), ms: v["ms"] };
    };
    const opened = await spike(kit, "source", { photo_uuid: uuids[0] });
    try {
      await kit.step("the folder open", async () => {
        const first = await spike(kit, "filter");
        kit.finding("the filter as it was", first["filter"]);
        await kit.client.request("select_photo", { uuid: uuids[3]! }, { timeoutMs: 60_000 });
        kit.finding("no filter, one selected", { opened: opened["error"] ?? "opened", list: await visible() });
        const set = await spike(kit, "filter", { set: { filtersActive: true, minRating: 4, ratingOp: ">=" } });
        await kit.client.request("select_photo", { uuid: uuids[0]! }, { timeoutMs: 60_000 });
        kit.finding("four stars or more, one selected", { set: set["error"] ?? set["filter"], list: await visible() });
        const back = await spike(kit, "filter", { restore: true });
        kit.finding("filter put back", JSON.stringify(back["filter"]) === JSON.stringify(first["filter"]));
        kit.finding("after the filter was put back", await visible());
        return { checks: { "the folder opened": opened["error"] === undefined, "the filter was read": first["error"] === undefined }, detail: null };
      });
    } finally {
      await spike(kit, "filter", { restore: true });
      await spike(kit, "source", { restore: true });
    }
  },
};
