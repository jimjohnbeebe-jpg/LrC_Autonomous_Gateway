// `npm run catalog-guard:check` (GitHub issue #354): the steps. The user's list cannot be set from here, on purpose, so the
// plugin's `try_list` lays a second list over it for a moment (CatalogGuard.lua): it can refuse more, never less. The one
// write is a photo's own rating written again. That the page's field and button work is Jim's to see.
// Report: docs\reports\phase11\CATALOG-GUARD-354.md.

import path from "node:path";
import { BridgeError } from "../bridge/index.js";
import { callTool, type CheckRun } from "./check-kit.js";
import { step, type Json } from "./library-check.js";

const OTHER = "C:\\AVG no such folder\\other.lrcat";
const REFUSED = "CATALOG_NOT_ALLOWED";
const firstPhoto = (j: Json): Json => (Array.isArray(j["photos"]) ? (j["photos"] as Json[]) : [])[0] ?? {};

export async function guardSteps(c: CheckRun): Promise<void> {
  const { client, tools, catalogPath } = c;
  if (client.hello()?.catalog_guard !== true) {
    throw new Error("Wrong build: this plugin has no list of approved catalogs. File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.");
  }
  const tryList = (list: string, seconds = 60) => client.request("catalog_guard", { try_list: list, seconds });
  const uuid = firstPhoto(await callTool(tools, "lr_search_photos", { limit: 1 }))["uuid"];
  if (typeof uuid !== "string") throw new Error("this catalog has no photo: import one, then run this again. Nothing was written.");
  const rating = Number((await client.request("get_metadata", { photo_uuid: uuid }) as Json)["rating"] ?? 0);
  const rate = () => callTool(tools, "lr_set_rating", { uuids: [uuid], rating });
  const direct = () => client.request("set_rating", { photo_uuid: uuid, rating }).then(() => "written", (err: unknown) => (err instanceof BridgeError ? err.code : String(err)));
  try {
    await step(c, "the list as the user has it lets this catalog through", async () => {
      const s = await tryList("", 0);
      return { checks: { "the open catalog's path": s.path === catalogPath, allowed: s.allowed }, detail: s };
    });
    await step(c, "another catalog approved: changes are refused, reads work", async () => {
      await tryList(OTHER);
      const [tool, command, begin, info, found] = [await rate(), await direct(), await callTool(tools, "lr_begin_session", {}), await callTool(tools, "lr_get_catalog_info", {}), await callTool(tools, "lr_search_photos", { limit: 1 })];
      const message = String(tool["message"]);
      return {
        checks: {
          "lr_set_rating refused": tool["code"] === REFUSED,
          "both catalogs named": message.includes(catalogPath) && message.includes(OTHER),
          "the plugin refuses the command itself": command === "catalog_not_allowed",
          "lr_begin_session refused": begin["code"] === REFUSED,
          "lr_get_catalog_info says so": (info["approved_catalogs"] as Json | undefined)?.["open_catalog_approved"] === false,
          "lr_search_photos works": firstPhoto(found)["uuid"] === uuid,
        },
        detail: { tool, command, begin, approved_catalogs: info["approved_catalogs"] },
      };
    });
    for (const [what, list] of [["this file, in capitals", catalogPath.toUpperCase()], ["its folder, with forward slashes", path.win32.dirname(catalogPath).replaceAll("\\", "/")]] as const) {
      await step(c, `approved as ${what}: the change goes through`, async () => {
        await tryList(list);
        const [tool, command] = [await rate(), await direct()];
        return { checks: { "lr_set_rating": tool["code"] === undefined && !JSON.stringify(tool).includes(REFUSED), "the command": command === "written" }, detail: { list, tool, command } };
      });
    }
    await step(c, "a list that cannot be read: every change is refused", async () => {
      const s = await tryList("not a path");
      const command = await direct();
      return { checks: { "a problem is named": s.problem !== undefined, "the command refused": command === "catalog_not_allowed" }, detail: { s, command } };
    });
  } finally {
    await tryList("", 0);
  }
  await step(c, "afterwards the user's own list is back", async () => {
    const command = await direct();
    return { checks: { "the change goes through": command === "written" }, detail: command };
  });
}
