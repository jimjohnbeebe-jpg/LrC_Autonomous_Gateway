// What the parity checks of issues #406 and #382 share: the size and quality of an lr_get_preview without a size, on a
// real photo, and the system report beside status.txt.

import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { IntentLibrary } from "../intents/index.js";
import { ENGINE_VERSION, Tools } from "../mcp/index.js";
import { PageSettings } from "../settings/index.js";
import { call, type Json } from "./library-check.js";
import type { Kit, Photo, Seen } from "./parity/check.js";

export const RAW = "20260907-_OZ80093.NEF";
const longOf = (j: Json): number => Math.max(Number(j["width"]), Number(j["height"]));

/** The kit's tools have no settings page; these read it, as the engine a client starts does (mcp\main.ts). */
export function pageTools(kit: Kit): { tools: Tools; page: PageSettings } {
  const page = new PageSettings(kit.client);
  const { client, map, previews } = kit;
  return { page, tools: new Tools({ client, map, previews, settings: page, intents: new IntentLibrary({ map }), sessionLogDir: kit.out, engineVersion: ENGINE_VERSION, ensureBridge: () => Promise.resolve(), hud: false }) };
}

/** A preview without a size is as large as the page says; the one after it with a size is not. `want`: what the page must say. */
export async function pageSized(kit: Kit, photo: Photo, want?: number): Promise<Seen> {
  const { tools, page } = pageTools(kit);
  const plain = await call(tools, "lr_get_preview", { uuid: photo.uuid });
  const asked = await call(tools, "lr_get_preview", { uuid: photo.uuid, long_edge: 900 });
  const size = page.last()?.values.long_edge;
  return {
    checks: {
      "the page was read": size !== undefined,
      ...(want !== undefined ? { [`the page says ${want}`]: size === want } : {}),
      "the preview has the page's size": plain["long_edge_from"] === "page" && longOf(plain) === size,
      "a size in the call wins": asked["long_edge_from"] === "argument" && longOf(asked) === 900,
    },
    detail: { size, plain, asked },
  };
}

/** A preview in a session has the session's size, and the next step does not render the photo again first. */
export async function sessionSized(kit: Kit, photo: Photo): Promise<Seen> {
  await kit.client.request("select_photo", { uuid: photo.uuid, in_develop: true }, { timeoutMs: 60_000 });
  const begun = await kit.call("lr_begin_session", { max_passes: 2, long_edge: 1000, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
  const session_id = String(begun["session_id"]);
  try {
    const preview = await kit.call("lr_get_preview", { session_id });
    const stepped = await kit.call("lr_step", { session_id, rationale: "upkeep check", return_image: "none", settings: { contrast: 10 } });
    return {
      checks: {
        "the preview has the session's size": preview["long_edge_from"] === "session" && longOf(preview) === 1000,
        "the step was made": stepped["ok"] === true,
        "without another render first": stepped["metrics_refreshed"] === undefined,
      },
      detail: { begun, preview, stepped },
    };
  } finally {
    await kit.call("lr_end_session", { session_id, outcome: "accept" });
  }
}

export const REPORT_DIR = path.join(process.env["LOCALAPPDATA"] ?? "", "LrC-AVG");

/** status.txt and system-info.txt as the Status menu item left them since `since` (ms). Their text is not kept: it can name folders. */
export function statusFiles(since: number, dir = REPORT_DIR): Seen {
  const seen = (name: string): { fresh: boolean; bytes: number } => {
    const file = path.join(dir, name);
    if (!existsSync(file)) return { fresh: false, bytes: 0 };
    const s = statSync(file);
    return { fresh: s.mtimeMs >= since - 2000, bytes: s.size };
  };
  const [status, report] = [seen("status.txt"), seen("system-info.txt")];
  return {
    checks: { "status.txt is new": status.fresh, "system-info.txt is new": report.fresh, "and has a report in it": report.bytes > 200 },
    detail: { status, report },
  };
}
