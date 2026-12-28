// Entry point of the bridge module (engine <-> Lightroom plugin).

export { BridgeClient, BridgeError } from "./client.js";
export { RetryingBridgeClient } from "./retrying-client.js";
export type { BridgeClientOptions, BridgeState, BridgeStats } from "./client.js";
export type { CommandObserver } from "./types.js";
export { DEFAULT_COMMAND_PORT, DEFAULT_EVENT_PORT, TOKEN_CHECK_CHARS, defaultPortsPath, defaultTokenPath, readPortsFile, readStatusLrcVersion } from "./endpoint.js";
export type { BridgePorts, PortsChoice } from "./endpoint.js";
export { DEFAULT_MAX_LINE_CHARS, LineSplitter, LineTooLongError } from "./lines.js";
export { COMMANDS, PROTOCOL_VERSION } from "./protocol.js";
export { PRESET_SCOPES, presetEntry } from "./protocol-presets.js";
export type { PresetEntry, PresetScope } from "./protocol-presets.js";
export { PLUGIN_VERSION, UPDATE_HUD_NOTE, pluginVersionAtLeast, updateNotices } from "./version.js";
export { MIN_SUPPORTED_LRC, TESTED_LRC, historyNotices, lightroomNotices, lrcOlderThan, maskVersionWarnings } from "./lightroom.js";
export { HUD_END_STAGES, HUD_EVENTS, HUD_GUARDRAIL, HUD_LIMITS, HUD_STAGES, HUD_VARIANTS, hudEventSchemas, hudUpdatePayloadSchema, hudUpdateResultSchema, parseHudEvent, HUD_DECK_PLUGIN, HUD_SHOW_EVENT, hudDeckPayloadSchema, hudDeckResultSchema, hudShowSchema } from "./hud-protocol.js";
export type { HudEvent, HudEventName, HudStage, HudUpdatePayload } from "./hud-protocol.js";
export type { AuditPhoto, AuditRead, CatalogGuardState, OwnMarks, UndoMark } from "./protocol-catalog.js";
export type { AiWatch, CommandName, CommandPayloads, CommandResult, CriteriaUnion, EventEnvelope, PhotoExpect, SearchCriterion, SpotAct } from "./protocol.js";
export type { HelloResult } from "./protocol-results.js";
