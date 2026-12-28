// HDR editing (GitHub issue #360): the names, keys and ranges of Lightroom's HDR switch, its limit and the seven sliders of the
// SDR rendition, for lr_set_hdr, lr_get_metadata raw and lr_set_develop_settings (sdk-passthrough.ts). They are not in the
// canonical map: a step, a look or a sync that reads "every setting" would then carry a photo's HDR state to other photos.
//
// Measured on Lightroom Classic 16.1, on a raw and a JPEG [handle: docs\reports\phase11\PARITY-PROBES.md "P3, HDR"]: turning HDR
// on added only the four ExtendedToneCurvePV2012 curves, equal to the photo's own; turning it off removed them and the picture
// was as before. The seven sliders keep their values while HDR is off.

import type { ParamSpec } from "./canonical.js";
import { ParamError } from "./param-error.js";
import { validate } from "./validate.js";

type SdkSettings = Record<string, unknown>; // map.ts SdkSettings: importing it would close a cycle
const P3 = "[handle: docs\\reports\\phase11\\PARITY-PROBES.md \"P3, HDR\"]";
const slider = (sdkKey: string): ParamSpec => ({ kind: "number", sdkKey, min: -100, max: 100, rangeSource: P3 });

/** Lightroom's HDR edit mode, 0 or 1 (map.ts reads and writes the point curves by it). */
export const HDR_MODE_KEY = "HDREditMode";
const LIMIT: ParamSpec = { kind: "number", sdkKey: "HDRMaxValue", min: 1, max: 8, rangeSource: P3 };
export const SDR_SLIDERS = {
  brightness: slider("SDRBrightness"),
  contrast: slider("SDRContrast"),
  highlights: slider("SDRHighlights"),
  shadows: slider("SDRShadows"),
  whites: slider("SDRWhites"),
  clarity: slider("SDRClarity"),
  blend: slider("SDRBlend"),
} as const;
export type SdrSlider = keyof typeof SDR_SLIDERS;
export const SDR_NAMES = Object.keys(SDR_SLIDERS) as SdrSlider[];
export type SdrValues = { [K in SdrSlider]?: number | undefined };
export type HdrRequest = { active?: boolean | undefined; limit?: number | undefined; sdr?: SdrValues | undefined };
export type HdrState = { active: boolean; limit: number | null; sdr: Record<SdrSlider, number | null> };

const BY_KEY = new Map<string, [string, ParamSpec]>([
  [HDR_MODE_KEY, ["hdr.active", { kind: "switch", sdkKey: HDR_MODE_KEY }]],
  [LIMIT.sdkKey, ["hdr.limit", LIMIT]],
  ...SDR_NAMES.map((n): [string, [string, ParamSpec]] => [SDR_SLIDERS[n].sdkKey, [`sdr.${n}`, SDR_SLIDERS[n]]]),
]);

/** Whether `key` is one of the HDR keys, its value checked (ParamError when it does not fit). */
export function checkHdrKey(key: string, value: unknown): boolean {
  const known = BY_KEY.get(key);
  if (known) validate(known[0], known[1], value);
  return known !== undefined;
}

const number = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** The photo's HDR settings, whether or not HDR is on; null for a photo whose settings have no HDR switch. */
export function hdrOf(sdk: Readonly<SdkSettings>): HdrState | null {
  const mode = number(sdk[HDR_MODE_KEY]);
  if (mode === null) return null;
  return { active: mode === 1, limit: number(sdk[LIMIT.sdkKey]), sdr: Object.fromEntries(SDR_NAMES.map((n) => [n, number(sdk[SDR_SLIDERS[n].sdkKey])])) as HdrState["sdr"] };
}

/** The keys to write for a limit and SDR sliders, checked. The switch is written before them, by itself. */
export function hdrWrites(ask: Omit<HdrRequest, "active">): SdkSettings {
  const out: SdkSettings = {};
  if (ask.limit !== undefined) out[LIMIT.sdkKey] = ask.limit;
  for (const [name, value] of Object.entries(ask.sdr ?? {})) {
    if (value === undefined) continue;
    const spec = SDR_SLIDERS[name as SdrSlider];
    if (!spec) throw new ParamError("unknown_parameter", `Unknown SDR slider "${name}"`, name);
    out[spec.sdkKey] = value;
  }
  for (const [key, value] of Object.entries(out)) checkHdrKey(key, value);
  return out;
}
