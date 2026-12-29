// Result schemas of plugin 0.22.0's metadata commands (plugin\LrC-AVG.lrplugin\Metadata.lua; GitHub
// issues #111, #112, #139 gap 4), kept apart from protocol-results.ts by size; protocol.ts merges both
// into COMMANDS. The GPS schemas live here, so this file imports nothing of the bridge's own.

import { z } from "zod";

/** A GPS position as the plugin sends it (Photos.lua position). */
export const gpsPosition = z.object({ latitude: z.number(), longitude: z.number() });

/**
 * A photo's GPS position as set_gps reads it (plugin 0.10.0, Library.lua gpsOf), `false` for none:
 * a Lua table cannot hold a nil field, so "none" needs a value the plugin's Json.lua writes [inference].
 */
export const gpsWire = z.union([gpsPosition, z.literal(false)]);

/** A photo's exposure settings (Photos.lua exposureFrom): seconds, f-number, ISO, EV; a part it has not got is left out, false for none. */
export const exposureSettings = z.union([z.literal(false), z.object({ shutter_speed: z.number(), aperture: z.number(), iso: z.number(), bias: z.number() }).partial()]);

/** What set_gps reads beside the position (issue #352, Gps.lua): meters and degrees, `false` for none; an older plugin sends nothing. */
export const gpsMoreWire = z.object({ altitude: z.union([z.number(), z.literal(false)]), direction: z.union([z.number(), z.literal(false)]) });

const targeted = { uuid: z.string().min(1) };

/**
 * A photo's text fields as Metadata.lua reads them, "" for none, by SDK metadata key: title, caption and headline;
 * plugin 1.5.0 adds creator, copyright, the location fields and (Lightroom 13.2 or later) the accessibility texts.
 */
const iptcText = z.record(z.string(), z.string());

/** One photo before and after a write, as set_rating's result (protocol-results.ts). */
const written = <T extends z.ZodType>(value: T) =>
  z.object({
    ...targeted,
    filename: z.string().optional(),
    before: value,
    after: value.optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  });

export const METADATA_RESULTS = {
  // The pick flag (1, 0, -1) or title, caption and headline before and after; not written when the
  // photo already held them.
  set_flag: written(z.number()),
  set_iptc: written(iptcText),
  list_metadata_presets: z.object({ presets: z.array(z.object({ name: z.string(), id: z.string() })) }),
  // Issue #330: the file written, and the listing read again after it.
  create_metadata_preset: z.object({ path: z.string(), presets: z.array(z.object({ name: z.string(), id: z.string() })) }),
  // Only what differs, by SDK key ("keywords": the paths); with after_error, every value held before. `partial`:
  // only the text fields and keywords could be read.
  apply_metadata_preset: z.object({
    ...targeted,
    filename: z.string().optional(),
    changes: z.array(z.object({ field: z.string(), before: z.unknown(), after: z.unknown() })),
    partial: z.boolean().optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  // A part whose read failed is absent and named in `errors`. `stack` is false outside a stack. Loose: plugin
  // 1.5.0 sends every text field of iptcText by its SDK key, and label, rating, capture_time, path, copy_name
  // and virtual_copy; since issue #359 also the fields of Metadata.lua EXTENDED that hold text, and copyrightState when it is set.
  get_metadata: z.looseObject({
    // Issue #309: seconds since 2001-01-01 GMT, and the open catalog; an older plugin sends neither.
    last_edit: z.number().optional(),
    // Issue #309 group 3: the capture time in the same seconds, false for none; an older plugin sends neither.
    capture_seconds: z.union([z.number(), z.literal(false)]).optional(),
    // Issue #336: seconds, f-number, ISO and EV, each when the photo has it, false for none; an older plugin sends nothing.
    exposure: exposureSettings.optional(),
    catalog_path: z.string().optional(),
    label: z.string().optional(),
    rating: z.number().optional(),
    capture_time: z.string().optional(),
    path: z.string().optional(),
    copy_name: z.string().optional(),
    virtual_copy: z.boolean().optional(),
    /** Issue #403: true when the photo is locked against AI edits. */
    edit_protected: z.boolean().optional(),
    ...targeted,
    filename: z.string().optional(),
    title: z.string().optional(),
    caption: z.string().optional(),
    headline: z.string().optional(),
    flag: z.number().optional(),
    keywords: z.array(z.string()).optional(),
    gps: gpsWire.optional(),
    // Issue #352: meters and degrees, false for none; an older plugin sends neither.
    gps_altitude: z.union([z.number(), z.literal(false)]).optional(),
    gps_direction: z.union([z.number(), z.literal(false)]).optional(),
    stack: z
      .union([
        z.literal(false),
        z.object({ position: z.number().optional(), count: z.number().optional(), collapsed: z.boolean(), top_uuid: z.string().optional() }),
      ])
      .optional(),
    errors: z.array(z.string()).optional(),
  }),
} as const;
