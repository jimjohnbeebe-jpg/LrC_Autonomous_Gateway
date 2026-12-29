// Entry point of the memory module (GitHub issue #482).

export { DIGEST_SCHEMA_ID, changedSettings, digestLineSchema, digestOf } from "./digest.js";
export type { DigestLine } from "./digest.js";
export { MemoryStore, defaultMemoryDir } from "./store.js";
export type { Sweep } from "./store.js";
export { MAX_PREFERENCES, MAX_TEXT, MemoryError, STAGES, STATED_SCHEMA_ID, StatedMemory, holdsFor } from "./stated.js";
export type { About, Changed, MemoryErrorCode, Preference, Scope, Stage } from "./stated.js";
