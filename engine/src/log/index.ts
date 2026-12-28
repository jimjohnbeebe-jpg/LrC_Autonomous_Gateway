// Entry point of the log module.

export { ToolLog, defaultLogDir } from "./tool-log.js";
export { KEEP_DECK_LOG_DAYS, KEEP_TOOL_LOG_DAYS, tidyLogs } from "./tidy-logs.js";
export type { ToolLogPendingRecord, ToolLogRecord } from "./tool-log.js";
export {
  RECIPE_SCHEMA_ID,
  SESSION_LOG_SCHEMA_ID,
  SessionLogFiles,
  canonicalSettingsSchema,
  clientIdentitySchema,
  dayStamp,
  metricsDeltaSchema,
  metricsSummarySchema,
  recipeSchema,
  sessionLogSchema,
  writeJson,
} from "./session-log.js";
export { buildOnDisk, engineChanged, type Build, type EngineChange } from "./build-on-disk.js";
export { KEEP_OPERATIONS, WriteJournal, foldJournal, writeJournalPath } from "./write-journal.js";
export type { Failure, JournalCommand, JournalMark, JournalOperation, JournalWriter } from "./write-journal.js";
export { maskPassSchema } from "./mask-log.js";
export type { AiTrace, MaskPassEntry } from "./mask-log.js";
export type { ClientIdentity, EndedByEntry, GuardrailAction, HudEventEntry, PassEntry, ProbeEntry, Recipe, SessionLogData, VariantEntry } from "./session-log.js";
export { SESSION_LOG_V1_SCHEMA_ID, anySessionLogSchema, sessionLogV1Schema } from "./session-log-v1.js";
export type { AnySessionLog, SessionLogV1Data } from "./session-log-v1.js";
