// Preview pipeline (ARCHITECTURE section 6, PRD section 6.8).
//
// The plugin renders an LrExportSession JPEG of the target photo into its temp folder and returns
// the file's path; the preview never crosses the socket (Phase 0, P-01 and D-01). This side:
//   1. asks for the export (`export_preview`),
//   2. reads the file, then deletes it: only a file inside the previews folder is read or deleted,
//      so a bad path in a response cannot make the engine touch anything else,
//   3. keeps the JPEG as exported when it already fits the long edge and has no rotation tag, so it
//      is not compressed twice; otherwise shrinks and rotates it with sharp at the same quality,
//   4. hashes the JPEG that is sent on (SHA-256; the freshness record, ARCHITECTURE 6.3) and measures it,
//      or, with `measureEdge` (a session's measure_long_edge, issue #168), exports at that larger edge,
//      measures the whole export upright and sends on the JPEG shrunk to the long edge.
// Leftover files are purged when the engine starts and when it exits (PRD NFR-6).
//
// The previews folder is <os.tmpdir()>\LrC-AVG\previews, the folder the plugin writes into
// (<Lightroom temp>\LrC-AVG\previews, plugin\LrC-AVG.lrplugin\Preview.lua). The two temp folders are
// the same: the Phase 1 check looked for the plugin's bridge.log under os.tmpdir() and found it
// [handle: engine\src\devtools\phase1-check-cli.ts PLUGIN_LOG; plugin_log_copied in the three
// docs\reports\phase1\P1\p1_check_*.json files], and os.tmpdir() equals %TEMP% [handle: Claude Code,
// 2026-09-26, node -e "os.tmpdir() === process.env.TEMP" -> true on Node v24.11.1, win32].

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { BridgeClient, CommandPayloads } from "../bridge/index.js";
import { choosePatch, computeMetrics, measureImage, type Metrics, type Patch, type Region, type RegionBox } from "../metrics/index.js";

export const PREVIEW_SOURCE = "export";
/** An export took ~2.6 s at 1600 px in S1 [handle: docs\reports\phase0\S1.md]; allow for a slow first one. */
const EXPORT_TIMEOUT_MS = 60000;
/** thumbnail_preview: over the plugin's own 20 s wait (Preview.lua THUMBNAIL_WAIT_SECONDS), so the plugin's refusal arrives first. */
const THUMBNAIL_TIMEOUT_MS = 30000;
/** Where a preview came from: the exact export (the default), or Lightroom's cached preview (fast, possibly stale; issue #216). */
export type PreviewSource = typeof PREVIEW_SOURCE | "thumbnail";

export function defaultPreviewDir(): string {
  return path.join(os.tmpdir(), "LrC-AVG", "previews");
}

/** A structured preview failure ({code, message, recoverable}, PRD NFR-7). */
export class PreviewError extends Error {
  readonly code: string;
  readonly recoverable: boolean;

  constructor(code: string, message: string, recoverable: boolean) {
    super(message);
    this.name = "PreviewError";
    this.code = code;
    this.recoverable = recoverable;
  }
}

/**
 * `regions` are measured too (metrics.regions), for a session's lr_set_regions. `targetUuid` guards
 * the selected photo; `photoUuid` (plugin 0.4.0, lr_sync_series) exports the photo with that uuid,
 * selected or not, and leaves the selection alone (engine\src\bridge\protocol.ts Target). Not both.
 * `measureEdge` (issue #168): when larger than longEdge, the export is made at it and measured whole,
 * so the metrics count pixels at that size; the JPEG sent is still at longEdge. Ignored with `fast`.
 */
export type PreviewRequest = { longEdge: number; quality: number; targetUuid?: string; photoUuid?: string; regions?: readonly Region[]; fast?: boolean; measureEdge?: number | null };

export type RenderedPreview = {
  uuid: string;
  jpeg: Buffer;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  /** False when the export was passed on as Lightroom wrote it. */
  reencoded: boolean;
  source: PreviewSource;
  metrics: Metrics;
  /** The long edge of the image the metrics were measured on: the export's with measureEdge, else the JPEG's. */
  measured_long_edge: number;
  /** With measureEdge: the export the metrics came from, kept so measureAgain measures the same pixels (Greptile, PR #264). */
  measured_from?: Buffer;
  rendered_at: string;
  timings: {
    /** The export inside the plugin (LrExportSession); for a thumbnail, the wait for Lightroom's callback. */
    export_ms: number;
    /** The export_preview command, sent to answered, as the engine saw it. */
    command_ms: number;
    /** Reading, deleting and (if needed) re-encoding the file. */
    file_ms: number;
    metrics_ms: number;
    total_ms: number;
  };
};

/** True when `file` is strictly inside `dir` (libraryiles.ts uses it for exports too). */
export function isInside(dir: string, file: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(file));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** The whole export, upright (as the JPEG sent on is), measured from one decode. */
async function measureUpright(file: Buffer, regions: readonly Region[]): Promise<Metrics> {
  const { data, info } = await sharp(file).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return computeMetrics(data, info.width, info.height, info.channels, regions);
}

/** Measure a render again with other regions (lr_set_regions), on the pixels its metrics came from. */
export function measureAgain(preview: Pick<RenderedPreview, "jpeg" | "measured_from">, regions: readonly Region[]): Promise<Metrics> {
  return preview.measured_from ? measureUpright(preview.measured_from, regions) : measureImage(preview.jpeg, regions);
}

/** The even patch of each box (metrics\patch.ts, issue #420), on the pixels the render's metrics came from; null for a box too small for one. */
export async function choosePatches(preview: Pick<RenderedPreview, "jpeg" | "measured_from">, boxes: readonly RegionBox[]): Promise<Array<Patch | null>> {
  if (boxes.length === 0) return [];
  const { data, info } = await sharp(preview.measured_from ?? preview.jpeg).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return boxes.map((box) => choosePatch(data, info.width, info.height, info.channels, box));
}

const ms = (since: number): number => Math.round((performance.now() - since) * 10) / 10;

export class PreviewService {
  private readonly client: BridgeClient;
  private readonly previewDir: string;
  private readonly exportTimeoutMs: number;

  constructor(client: BridgeClient, options: { previewDir?: string; exportTimeoutMs?: number } = {}) {
    this.client = client;
    this.previewDir = options.previewDir ?? defaultPreviewDir();
    this.exportTimeoutMs = options.exportTimeoutMs ?? EXPORT_TIMEOUT_MS;
  }

  directory(): string {
    return this.previewDir;
  }

  /** Delete everything in the previews folder (engine start and exit, PRD NFR-6). Never throws. */
  purge(): void {
    let names: string[];
    try {
      names = readdirSync(this.previewDir);
    } catch {
      return; // no folder yet
    }
    for (const name of names) {
      try {
        rmSync(path.join(this.previewDir, name), { recursive: true, force: true });
      } catch {
        // A file Lightroom still holds open; the next purge takes it.
      }
    }
  }

  async render(request: PreviewRequest): Promise<RenderedPreview> {
    const started = performance.now();
    if (request.photoUuid !== undefined && request.targetUuid !== undefined) throw new RangeError("a preview names its photo with photoUuid or targetUuid, not both");
    const measureEdge = !request.fast && request.measureEdge != null && request.measureEdge > request.longEdge ? request.measureEdge : null;
    const size = { long_edge: measureEdge ?? request.longEdge, quality: request.quality };
    const payload: CommandPayloads["export_preview"] =
      request.photoUuid !== undefined
        ? { ...size, photo_uuid: request.photoUuid }
        : { ...size, ...(request.targetUuid !== undefined ? { target_uuid: request.targetUuid } : {}) };
    const { quality: _quality, ...thumbnail } = payload;
    const res = request.fast
      ? await this.client.request("thumbnail_preview", thumbnail, { timeoutMs: THUMBNAIL_TIMEOUT_MS })
      : await this.client.request("export_preview", payload, { timeoutMs: this.exportTimeoutMs });
    const commandMs = ms(started);

    const fileStarted = performance.now();
    const file = this.take(res.path);
    let jpeg = file;
    let reencoded = false;
    const meta = await sharp(file).metadata();
    if (meta.format !== "jpeg") {
      throw new PreviewError("PREVIEW_UNREADABLE", `the export is ${String(meta.format)}, not a JPEG`, false);
    }
    let width = meta.width;
    let height = meta.height;
    const rotated = meta.orientation !== undefined && meta.orientation !== 1;
    if (rotated || Math.max(width, height) > request.longEdge) {
      const out = await sharp(file)
        .rotate()
        .resize({ width: request.longEdge, height: request.longEdge, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: request.quality })
        .toBuffer({ resolveWithObject: true });
      jpeg = out.data;
      width = out.info.width;
      height = out.info.height;
      reencoded = true;
    }
    const fileMs = ms(fileStarted);

    const metricsStarted = performance.now();
    const metrics = measureEdge === null ? await measureImage(jpeg, request.regions ?? []) : await measureUpright(file, request.regions ?? []);
    const metricsMs = ms(metricsStarted);

    return {
      uuid: res.uuid,
      jpeg,
      width,
      height,
      bytes: jpeg.length,
      sha256: createHash("sha256").update(jpeg).digest("hex"),
      reencoded,
      source: request.fast ? "thumbnail" : PREVIEW_SOURCE,
      metrics,
      measured_long_edge: Math.max(metrics.width, metrics.height),
      ...(measureEdge === null ? {} : { measured_from: file }),
      rendered_at: new Date().toISOString(),
      timings: { export_ms: Math.round(res.export_ms * 10) / 10, command_ms: commandMs, file_ms: fileMs, metrics_ms: metricsMs, total_ms: ms(started) },
    };
  }

  /** Read the exported file and delete it (and its folder, when that is a now-empty subfolder). */
  private take(file: string): Buffer {
    const refuse = (why: string): never => {
      throw new PreviewError("PREVIEW_PATH_REFUSED", `the plugin returned a preview path ${why}: ${file}`, false);
    };
    if (!isInside(this.previewDir, file) || !/\.jpe?g$/i.test(file)) refuse(`outside ${this.previewDir}`);
    // The same check on the real paths, so a symbolic link inside the folder cannot lead the read
    // to a file elsewhere (Greptile, PR #17); and only a regular file is read.
    let real: string;
    try {
      real = realpathSync(file);
      if (!isInside(realpathSync(this.previewDir), real)) refuse(`that resolves outside ${this.previewDir}`);
      if (lstatSync(file).isSymbolicLink() || !statSync(real).isFile()) refuse("that is not a regular file");
    } catch (err) {
      if (err instanceof PreviewError) throw err;
      throw new PreviewError("PREVIEW_UNREADABLE", `cannot read the exported preview: ${(err as Error).message}`, true);
    }
    let data: Buffer;
    try {
      data = readFileSync(real);
    } catch (err) {
      throw new PreviewError("PREVIEW_UNREADABLE", `cannot read the exported preview: ${(err as Error).message}`, true);
    }
    try {
      unlinkSync(file);
      const parent = path.dirname(path.resolve(file));
      if (isInside(this.previewDir, parent)) rmdirSync(parent); // fails, harmlessly, if not empty
    } catch {
      // Left for the next purge.
    }
    return data;
  }
}
