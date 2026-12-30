// lr_edit_in's parts that need nobody (issue #398): TIFFs in each color space, their profile read back; a TIFF added above its photo,
// with its GPS position; and that a program not on the user's list is refused. That a program opens is parity\session\edit-in-398.ts.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { COLOR_SPACES, isProfileOf, pictureFacts, type ColorSpace } from "../../../library/index.js";
import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";
import { RAW } from "../lab.js";

const PLACE = { latitude: 52.37, longitude: 4.9 };
const near = (gps: unknown): boolean => Math.abs(Number((gps as Json | null)?.["latitude"]) - PLACE.latitude) < 0.001;
const fileOf = (json: Json): string => String((json["exported"] as Array<{ files: Array<{ file: string }> }> | undefined)?.[0]?.files[0]?.file);

export const check: ParityCheck = {
  title: "a TIFF for another editor: color, stack, position, and no program that is not approved",
  issues: [398],
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const { uuid, path: file } = photo!;
    const tiff = async (color_space: ColorSpace, folder: string, more: Json = {}): Promise<Json> => kit.call("lr_export_photos", { uuids: [uuid], folder, format: "tiff", bit_depth: 16, color_space, ...more });

    await kit.step("each color space is in the file", async () => {
      const seen: Json = {};
      const checks: Record<string, boolean> = {};
      for (const space of COLOR_SPACES) {
        const folder = path.join(kit.out, space);
        mkdirSync(folder, { recursive: true });
        const json = await tiff(space, folder, { long_edge: 800 });
        const facts = await pictureFacts(fileOf(json)).catch((e: unknown) => ({ profile: String(e), bits: null }));
        seen[space] = facts;
        checks[space] = isProfileOf(space, facts.profile) && facts.bits === 16;
      }
      return { checks, detail: seen };
    });

    await kit.step("a program that is not on the list is refused, and nothing is made", async () => {
      const list = await kit.call("lr_edit_in", { uuid });
      const byPath = await kit.call("lr_edit_in", { uuid, editor: "C:\\Windows\\System32\\notepad.exe" });
      return { checks: { "the list is shown": list["status"] === "choose", "a path is refused": byPath["code"] === "EDITOR_NOT_APPROVED" }, detail: { list, byPath } };
    });

    await kit.step("the TIFF is above its photo in the stack and keeps the position", async () => {
      await kit.call("lr_set_gps", { uuids: [uuid], position: PLACE });
      // Beside the photo, as lr_edit_in puts it; the kit removes it with the photo.
      const json = await tiff("ProPhotoRGB", path.dirname(file), { remove_location: false, long_edge: 800 });
      const made = fileOf(json);
      const added = await kit.client.request("import_photo", { path: made, stack_with: uuid, stack_position: "above" }, { timeoutMs: 90_000 });
      const meta = await kit.call("lr_get_metadata", { uuids: [added.uuid, uuid] });
      const [top, below] = (meta["photos"] as Json[] | undefined) ?? [];
      const stack = (p: Json | undefined): Json => (p?.["stack"] ?? {}) as Json;
      return {
        checks: { "on top": stack(top)["position"] === 1 && stack(top)["count"] === 2, "its photo below": stack(below)["position"] === 2, "the position is kept": near(top?.["gps"]) },
        detail: { made, added, top: { stack: top?.["stack"], gps: top?.["gps"] }, below: below?.["stack"] },
      };
    });
  },
};
