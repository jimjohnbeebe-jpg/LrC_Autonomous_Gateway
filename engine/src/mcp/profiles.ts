// Tool profiles (issue #165, epic #207 decision D6 [stated: Jim, 2026-10-28, "Go with recommendations"]): which
// of the registered tools the server lists and accepts. LRC_AVG_TOOLS in the client's entry for this server picks
// one; unset, the default is "full", so a chat that had every tool keeps them (whether to make "edit" the default
// is Jim's call). "full" is every registered tool (server.ts TOOL_DEFS), so a tool added later is in it with no
// list to keep; "edit" is the named list below, and a test fails when a name in it is not registered.

import type { ToolDef } from "./defs-shared.js";

export const PROFILE_ENV = "LRC_AVG_TOOLS";
export const PROFILES = ["full", "edit"] as const;
/** Read-only mode (issue #285; upstream's LIGHTROOM_MCP_READ_ONLY [upstream claim: Automaat/lightroom-mcp@da96d97 server/src/read-only.ts]). */
export const READ_ONLY_ENV = "LRC_AVG_READ_ONLY";
export type ProfileName = (typeof PROFILES)[number];
export const DEFAULT_PROFILE: ProfileName = "full";

/**
 * The edit profile: what a chat needs to edit the selected photo. lr_help (the server's instructions point to it),
 * the photo's context and a preview, the intents list for lr_begin_session and lr_save_intent ("save this edit as a look",
 * PHASE10_PLAN "Third re-plan", rows 9+10), the session loop (begin, step, end),
 * lr_approve_pass and lr_select_variant (an approve_each_pass or Variants session answered in chat needs them) and
 * the four mask tools with lr_set_regions, which names the areas a mask pass is measured on (the mask tools tell the
 * AI to call it first; issue #219 item 4: "the AVG loop + context + masks").
 */
export const EDIT_TOOLS = [
  "lr_help",
  "lr_get_active_photo_context",
  "lr_get_preview",
  "lr_list_intents",
  "lr_save_intent",
  "lr_begin_session",
  "lr_step",
  "lr_review_renders",
  "lr_set_regions",
  "lr_approve_pass",
  "lr_select_variant",
  "lr_end_session",
  "lr_list_masks",
  "lr_create_mask",
  "lr_edit_mask",
  "lr_delete_mask",
  "lr_crop",
] as const;

/** The profile LRC_AVG_TOOLS names (any letter case); an unknown value gives the default and is returned as `ignored`. */
export function toolProfile(env: NodeJS.ProcessEnv = process.env): { name: ProfileName; ignored?: string } {
  const raw = env[PROFILE_ENV]?.trim().toLowerCase();
  if (!raw) return { name: DEFAULT_PROFILE };
  const known = PROFILES.find((p) => p === raw);
  return known ? { name: known } : { name: DEFAULT_PROFILE, ignored: raw };
}

/** Whether LRC_AVG_READ_ONLY is on. Any value but true, 1, false, 0 or nothing throws: a mistyped guard must not leave the writes open. */
export function readOnlyMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[READ_ONLY_ENV]?.trim().toLowerCase() ?? "";
  if (raw === "true" || raw === "1") return true;
  if (raw === "" || raw === "false" || raw === "0") return false;
  throw new Error(`${READ_ONLY_ENV}="${raw}" is not a value it takes: true or 1 turns read-only mode on, false, 0 or nothing off. The engine does not start, so that nothing is changed by mistake.`);
}

/** Whether the tool changes nothing: exports, presets, looks and edit sessions count as changes. */
export const isReadOnly = (d: ToolDef): boolean => d.annotations?.readOnlyHint === true;

/** The tools of a profile, in the registry's order; in read-only mode those that change nothing. */
export function profileDefs(all: ToolDef[], name: ProfileName, readOnly = false): ToolDef[] {
  const edit = new Set<string>(EDIT_TOOLS);
  return all.filter((d) => (name === "full" || edit.has(d.name)) && (!readOnly || isReadOnly(d)));
}

/** What lr_help reports about read-only mode. */
export function describeReadOnly(env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  const on = readOnlyMode(env);
  return {
    on,
    ...(on ? { note: "Only the tools that change nothing are listed; every other call is refused. Tell the user when they ask for an edit." } : {}),
    switch: `${READ_ONLY_ENV}=true or false in this server's env in the AI app's config, then restart the app`,
  };
}

/** What lr_help reports about the profile in force. */
export function describeProfile(env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  const { name, ignored } = toolProfile(env);
  return {
    name,
    tools: name === "full" ? "every tool, except those a Lightroom Classic is too old for (lr_get_catalog_info `features`)" : [...EDIT_TOOLS],
    ...(ignored !== undefined ? { ignored: `${PROFILE_ENV}="${ignored}" is not a profile (${PROFILES.join(", ")})` } : {}),
    switch: `${PROFILE_ENV}=${PROFILES.join(" or ")} in this server's env in the AI app's config, then restart the app`,
  };
}
