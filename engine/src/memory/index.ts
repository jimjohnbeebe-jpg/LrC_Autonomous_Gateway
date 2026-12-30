// Entry point of the memory module (GitHub issue #482).

export { DIGEST_SCHEMA_ID, changedSettings, digestLineSchema, digestOf } from "./digest.js";
export type { DigestLine } from "./digest.js";
export { MemoryStore, defaultMemoryDir } from "./store.js";
export type { Sweep } from "./store.js";
export { MAX_PREFERENCES, MAX_TEXT, STAGES, STATED_SCHEMA_ID, StatedMemory, holdsFor } from "./stated.js";
export type { About, Changed, Preference, Scope, Stage } from "./stated.js";
export { MemoryError } from "./lock.js";
export type { MemoryErrorCode } from "./lock.js";
export { LEARNED_SCHEMA_ID, LearnedMemory, MAX_LEARNED, byText, evidenceText, kindText } from "./learned.js";
export type { Decided, Overlay } from "./learned.js";
export { MIN_EDITS, MIN_SHARE, MOVES_SINCE, OFFSET_SHARE, WINDOW, proposals, recordsMoves, sinceKey, useOf } from "./tendencies.js";
export type { Proposal } from "./tendencies.js";
