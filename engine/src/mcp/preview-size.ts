// The size and quality of an lr_get_preview (GitHub issue #406). A size in the call wins. Without one, a preview during a
// session has the session's size and quality, so that the next step need not render the photo again
// (session\io.ts compares the last render's long edge); outside one, those of the Plug-in Manager page, read now, so a
// change there counts from the next preview on. The contact sheet, the photo stats and the comparisons keep sizes of their own.

import type { PageValues } from "../settings/index.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, readPageFolders, type ToolContext } from "./tools-shared.js";

export type PreviewSize = { longEdge: number; quality: number; from: "argument" | "session" | "page" | "default" };

export async function previewSize(ctx: ToolContext, asked: number | undefined): Promise<PreviewSize> {
  const session = ctx.sessions?.current() ?? null;
  if (session) return { longEdge: asked ?? session.long_edge, quality: session.quality, from: asked !== undefined ? "argument" : "session" };
  // A page that cannot be read now leaves what was read before, else the defaults; it never fails the preview.
  if (ctx.deps.settings) await readPageFolders(ctx);
  const page: Partial<PageValues> = ctx.deps.settings?.last()?.values ?? {};
  const from = asked !== undefined ? "argument" : page.long_edge !== undefined ? "page" : "default";
  return { longEdge: asked ?? page.long_edge ?? DEFAULT_LONG_EDGE, quality: page.quality ?? PREVIEW_QUALITY, from };
}
