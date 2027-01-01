// The Lightroom Classic versions LrC-AVG supports, and the notices for one outside them. A version
// outside [MIN_SUPPORTED_LRC, TESTED_LRC] gets a notice, never a refusal [stated: Jim, 2026-10-03,
// "Set version 15.0 as the baseline, but note that it might work on earlier versions (untested.)"].
// `lrc_version` is LrApplication.versionString() as the plugin sends it in hello and get_context
// [handle: plugin\LrC-AVG.lrplugin\Bridge.lua:75, :151; Develop.lua:107]: "15.6" [handle: docs\reports\phase6\lrc-version-check\check.txt
// section 1] and "15.5.1" [handle: docs\reports\phase5\PHASE5.md "Numbers", "Plugin, engine, connect time"] were observed.

/** The supported baseline: earlier versions may work but are untested. */
export const MIN_SUPPORTED_LRC = "15.0";
/**
 * The newest version tested [handle: docs\reports\phase11\SYNC-MASKS-274.md "Observed" run 2 (an accepted session and a
 * sync), GLOW-348.md "Observed" (two capped passes and a revert), DEVELOP-309.md runs 3 and 4; each on 16.1].
 */
export const TESTED_LRC = "16.1";
/** Where every mask kind was checked, and the kinds also made on a newer one (maskVersionWarnings). */
const MASKS_LRC = "15.6";
/**
 * [handle: docs\reports\phase11\, each on 16.1: MASK-GRADE-349.md run 4 (linear); DEVELOP-309\run4\check-f9e6061.json
 * (radial); SYNC-MASKS-274.md run 1 (sky, subject, linear, luminance);
 * RESET-BRUSH.md "Observed" (brush, each dab within 1 px of its place)]. No 16.1 run of ours made another kind.
 */
const NEWER_MASKS = { lrc: "16.1", kinds: ["linear", "radial", "luminance", "sky", "subject", "brush"] };

/**
 * Major and minor of a version string ("15.5.1" -> [15, 5]), or null. A patch release counts as its
 * minor version, so 15.6.1 is not "newer than tested" [inference: a patch release fixes bugs]. Text
 * after the number, such as a build tag, is ignored [inference: no such tag was observed].
 */
function majorMinor(version: string): [number, number] | null {
  const m = /^\s*(\d+)\.(\d+)(?:\.\d+)?(?![\w.])/.exec(version);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function compare(a: [number, number], b: [number, number]): number {
  return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
}

/** Whether this Lightroom is older than `minimum` ("14.3"); false when its version cannot be read. */
export function lrcOlderThan(lrcVersion: unknown, minimum: string): boolean {
  const v = typeof lrcVersion === "string" ? majorMinor(lrcVersion) : null;
  return v !== null && compare(v, majorMinor(minimum) as [number, number]) < 0;
}

/**
 * What to tell the user about this Lightroom version: nothing within the supported and tested range,
 * else one short sentence, short enough for one HUD note (bridge\hud-protocol.ts HUD_LIMITS.text).
 */
export function lightroomNotices(lrcVersion: unknown): string[] {
  const v = typeof lrcVersion === "string" ? majorMinor(lrcVersion) : null;
  if (!v) return [`Could not read the Lightroom Classic version. LrC-AVG supports ${MIN_SUPPORTED_LRC} and later.`];
  const shown = v.join(".");
  if (compare(v, majorMinor(MIN_SUPPORTED_LRC) as [number, number]) < 0) {
    return [`Lightroom Classic ${shown} is older than ${MIN_SUPPORTED_LRC}, the supported version. LrC-AVG may work but is untested.`];
  }
  if (compare(v, majorMinor(TESTED_LRC) as [number, number]) > 0) {
    return [`Lightroom Classic ${shown} is newer than ${TESTED_LRC}, the newest tested. A feature that is unavailable will say so.`];
  }
  return [];
}

/**
 * Issue #362: a catalog can have Develop History recording off (Lightroom 16.0). Revert, Abort and undoing a sync use
 * snapshots, not History; that they work with it off, and what History shows, is [unverified]. Nothing here changes it.
 */
export function historyNotices(recording: boolean | undefined): string[] {
  return recording === false ? ["Develop History recording is off in this catalog: edits may leave no History steps. Snapshots still undo them."] : [];
}

/**
 * Upstream writes mask geometry only on Lightroom Classic 15.6 and refuses any other version [upstream claim:
 * Automaat/lightroom-mcp 1040453, plugin\LightroomMCP.lrplugin\GuardedMaskWrite.lua:8, :385-392]. Here that check is
 * a warning on a mask change, never a refusal; the session's own guard (read-back, MASKS_CHANGED, revert) stays
 * [stated: Jim, 2026-10-28, "Go with recommendation": keep ours, add upstream's version check as a warning only].
 */
export function maskVersionWarnings(lrcVersion: unknown, kind: string): string[] {
  const v = typeof lrcVersion === "string" ? majorMinor(lrcVersion) : null;
  const checked = NEWER_MASKS.kinds.includes(kind) ? [MASKS_LRC, NEWER_MASKS.lrc] : [MASKS_LRC];
  if (v && checked.includes(v.join("."))) return [];
  return [`Masks of this kind were checked in Lightroom Classic ${checked.join(" and ")} only, and this is ${v ? v.join(".") : "a version that could not be read"}: look at the mask in Lightroom.`];
}
