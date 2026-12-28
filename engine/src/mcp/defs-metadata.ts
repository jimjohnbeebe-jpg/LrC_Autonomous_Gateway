// The MCP definitions of the catalog metadata tools (tools-metadata.ts): lr_set_flag, lr_set_iptc and
// lr_get_metadata (GitHub issues #111, #112, #139 gap 4; plugin 0.22.0); lr_set_color_label and lr_set_iptc's
// creator, copyright, location and accessibility fields (issue #218 rows 2-4, plugin 1.5.0).

import { z } from "zod";
import { COLOR_LABELS, FLAGS, MAX_TEXT, NO_STACK_WRITE, TEXT_FIELDS, type FlagName, type TextField } from "../library/index.js";
import { WRITE_RULES, uuids } from "./defs-catalog.js";
import { MAX_NAME_LENGTH } from "../presets/index.js";
import type { ToolDef } from "./defs-shared.js";
import { protectionMode } from "./fill-mark.js";
import { setColorLabel } from "./tools-metadata.js";
import { applyMetadataPreset, createMetadataPreset } from "./tools-metadata-presets.js";

const flagArgs = z.object({
  uuids,
  flag: z.enum(Object.keys(FLAGS) as [FlagName, ...FlagName[]]).describe('"pick" (flagged), "reject" or "none" (unflagged)'),
  protection_mode: protectionMode,
});
const text = (what: string) => z.string().max(MAX_TEXT).optional().describe(`the photos' ${what}, at most ${MAX_TEXT} characters; "" empties it; left out, it stays as it is`);
/** What each lr_set_iptc field is, in Lightroom's Metadata panel words [inference: the panel's labels]. */
const TEXT_WHAT: Record<TextField, string> = {
  title: "title",
  caption: "caption (the description)",
  headline: "headline",
  creator: "IPTC creator",
  copyright: "copyright notice",
  sublocation: "IPTC sublocation",
  city: "IPTC city",
  state: "IPTC state / province",
  country: "IPTC country",
  iso_country_code: "IPTC ISO country code (2 or 3 letters)",
  alt_text: "accessibility alt text (Lightroom Classic 13.2 or later)",
  extended_description: "accessibility extended description (Lightroom Classic 13.2 or later)",
  rights_usage_terms: "rights usage terms",
  copyright_info_url: "copyright info URL",
  creator_website: "IPTC creator website",
};
const iptcArgs = z
  .object({ uuids, ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, text(TEXT_WHAT[f])])) } as { uuids: typeof uuids } & Record<TextField, ReturnType<typeof text>>)
  .refine((a) => TEXT_FIELDS.some((f) => a[f] !== undefined), `give at least one of ${TEXT_FIELDS.join(", ")}`);
const metadataArgs = z.object({
  uuids,
  raw: z
    .boolean()
    .optional()
    .describe("true: also each photo's Develop settings, `develop`: by setting name (`settings`, as lr_step takes them) and as Lightroom reports them (`sdk`, its own key names); default false"),
  expect_catalog: z.string().min(1).optional().describe("the `catalog.path` of an earlier answer: refused with WRONG_CATALOG when another catalog is open (uuids saved from one catalog may not be this one's)"),
});
const labelArgs = z.object({ uuids, label: z.enum(COLOR_LABELS).describe('the colour label; "none" removes it'), protection_mode: protectionMode });

const presetArgs = z
  .object({
    uuids,
    preset_id: z.string().min(1).optional().describe('the preset\'s id from lr_list_presets with kind "metadata" (preferred)'),
    preset_name: z.string().min(1).optional().describe("or its name; refused with the candidates when it is ambiguous"),
    dry_run: z.boolean().optional().describe("true: write nothing, return each photo's current and new values"),
    confirm: z.boolean().optional().describe("must be true to write: the user agreed to apply this preset to these photos"),
  })
  .refine((a) => (a.preset_id === undefined) !== (a.preset_name === undefined), "give preset_id or preset_name, one of them");

const createPresetArgs = z
  .object({
    name: z.string().min(1).max(MAX_NAME_LENGTH).describe('the new preset\'s name; one in use is refused; none of < > : " / \\ | ? *'),
    fields: z
      .strictObject(Object.fromEntries(TEXT_FIELDS.map((f) => [f, z.string().min(1).optional()])) as Record<TextField, z.ZodOptional<z.ZodString>>)
      .refine((f) => Object.values(f).some((v) => v !== undefined), "fields must name at least one field")
      .optional()
      .describe("the preset's fields and their text, by lr_set_iptc's names; or from_photo with copy_fields"),
    from_photo: z.string().min(1).optional().describe("a photo's uuid to copy the text from"),
    copy_fields: z.array(z.enum(TEXT_FIELDS as [TextField, ...TextField[]])).min(1).optional().describe("with from_photo: which of its fields to copy; an empty one is left out"),
    confirm: z.boolean().optional().describe("true: write it; the user has seen the name and the fields and agreed"),
  })
  .refine((a) => (a.fields === undefined) !== (a.from_photo === undefined), "give fields or from_photo, one of them")
  .refine((a) => (a.from_photo === undefined) === (a.copy_fields === undefined), "from_photo and copy_fields go together");

export const METADATA_DEFS: ToolDef[] = [
  {
    name: "lr_create_metadata_preset",
    groups: ["library"],
    title: "Create a metadata preset",
    description:
      "Make a new Lightroom metadata preset with exactly the text fields given (`fields`), or with fields copied from a photo (`from_photo`, `copy_fields`). It holds no other field, so applying it " +
      "leaves the rest of a photo's metadata alone. Call it first without confirm: it writes nothing and returns the name and every field to show the user; after their yes call it again with " +
      "confirm: true. A name in use is refused (PRESET_EXISTS); no existing preset is ever changed. `restart_needed`: true when Lightroom lists the preset only after a restart, as 16.1 does. No photo is changed.",
    schema: createPresetArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(createMetadataPreset, args as z.infer<typeof createPresetArgs>),
  },
  {
    name: "lr_apply_metadata_preset",
    groups: ["library"],
    title: "Apply a metadata preset to photos",
    description:
      'Apply one Lightroom metadata preset (lr_list_presets with kind "metadata") to photos named by uuid. It can overwrite any metadata ' +
      "field. Each photo's `before` and `after` list only the fields that changed; a photo where nothing readable changed is in `failed` " +
      "(NOTHING_CHANGED). With dry_run: true it writes nothing and returns, for each photo, the current and the new value of every field the preset would change (a new value of \"\" empties the field); show the user " +
      "that, then call with confirm: true. A preset whose file cannot be read is refused there (PRESET_UNREADABLE), never guessed. No History step or snapshot covers this: only lr_set_iptc's " +
      "fields, keywords, rating, colour label and GPS can be put back with a tool, anything else with Edit > Undo in Lightroom. A photo that " +
      "fails is listed in `failed` and the others are still written; if Lightroom stops answering, the call stops and names the photo that may " +
      "still have been written (`maybe_written`). Not while a session is open.",
    schema: presetArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(applyMetadataPreset, args as z.infer<typeof presetArgs>),
  },
  {
    name: "lr_set_flag",
    groups: ["library", "culling"],
    title: "Set pick flags",
    description: `Set the pick flag of photos named by uuid: pick, reject or none. \`before\` and \`after\` give each photo's flag. ${WRITE_RULES}`,
    schema: flagArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.setFlag(args as z.infer<typeof flagArgs>),
  },
  {
    name: "lr_set_color_label",
    groups: ["library", "culling"],
    title: "Set colour labels",
    description: `Set the colour label of photos named by uuid: red, yellow, green, blue, purple or none. \`before\` and \`after\` give each photo's label. ${WRITE_RULES}`,
    schema: labelArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(setColorLabel, args as z.infer<typeof labelArgs>),
  },
  {
    name: "lr_set_iptc",
    groups: ["library"],
    title: "Set IPTC text, location and alt text",
    description:
      "Set text metadata of photos named by uuid: title, caption, headline, creator, creator_website, copyright, rights_usage_terms, " +
      "copyright_info_url, the IPTC location (sublocation, city, state, country, iso_country_code; GPS is lr_set_gps) and the accessibility " +
      "alt_text and extended_description (Lightroom Classic 13.2 or later, else FEATURE_UNAVAILABLE). A field left out is not touched, \"\" empties it. `before` and `after` give each photo's text " +
      `fields. ${WRITE_RULES}`,
    schema: iptcArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.setIptc(args as z.infer<typeof iptcArgs>),
  },
  {
    name: "lr_get_metadata",
    groups: ["core"],
    title: "Read photos' metadata",
    description:
      "Read the catalog metadata of photos named by uuid: the text fields lr_set_iptc writes (\"\" for none; alt_text and " +
      "extended_description from Lightroom Classic 13.2), flag (pick, reject or none), label (the colour label, none for none), rating, " +
      "capture_time, last_edit_time (UTC, null for none), path, copy_name and virtual_copy, keywords (as paths, the form lr_set_keywords takes), gps ({latitude, longitude}, " +
      "null for none), exposure (shutter_speed in seconds, aperture, iso, bias in EV; null for none) and stack (null outside one, else position (1 = top), count, collapsed and top_uuid); and once, `catalog` (the open catalog's path and name). Read these before a write so " +
      "the user sees what will change. A photo Lightroom could not find is listed in `failed`; a part it could not read is left out and " +
      `named in \`errors\`. With raw: true, also every Develop setting (\`develop\`), with \`lens_blur\` (null for none), \`point_colors\` (the photo's own swatches), \`spots\` (the Remove tool's) and \`hdr\` decoded. ${NO_STACK_WRITE} Changes nothing.`,
    schema: metadataArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.getMetadata(args as z.infer<typeof metadataArgs>),
  },
];
