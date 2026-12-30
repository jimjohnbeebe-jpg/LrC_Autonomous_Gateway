// Entry point of the library module: the catalog tools kept from Automaat (PHASE6_PROTOTYPE_PLAN
// row 2; the MCP side is mcp\tools-catalog.ts and mcp\defs-catalog.ts).

export { CATALOG_READ_TIMEOUT_MS, DEFAULT_PAGE, FILE_TYPES, LABEL_VALUES, MAX_PAGE, WHERE_NOTICE, WHERE_PLUGIN, isCalendarDay, listing, searchCriteria, shiftDay } from "./search.js";
export type { FileType, LabelName, SearchFilters } from "./search.js";
export { filtersOf, rulesMatch } from "./search-rules.js";
export {
  ACCESSIBILITY_FIELDS,
  COLOR_LABELS,
  COPYRIGHT_STATES,
  EXTENDED_FIELDS,
  EXTENDED_KEYS,
  FLAGS,
  IPTC_FIELDS,
  IPTC_KEYS,
  MAX_TEXT,
  METADATA_PLUGIN,
  NO_STACK_WRITE,
  TEXT_FIELDS,
  TEXT_KEYS,
  catalogRef,
  flagName,
  folderPath,
  lastEditTime,
  textFromWire,
  sameIptc,
  textNotTaken,
  textToWire,
  LR_EPOCH_SECONDS,
} from "./metadata.js";
export type { ColorLabel, ExtendedField, FlagName, IptcField, IptcFields, IptcText, TextField } from "./metadata.js";
export { KEYWORD_SEPARATOR, keywordKey, keywordLevels, keywordsNotTaken, normalizeKeyword } from "./keywords.js";
export { MAX_TEMPLATES, MAX_TEMPLATE_BYTES, exportPresetRoots, findExportPreset, listExportPresets, type PresetRoot } from "./export-presets.js";
export { applyPreset, type AppliedPreset } from "./export-preset-apply.js";
export { contentOf, metadataPresetRoots, metadataPresetText, readMetadataPresets, type PresetFields } from "./metadata-presets.js";
export { MAX_FILE_NAMES, NAMES_PER_SEARCH, matchNames, nameCriteria, nameKey, readEvery, stripPhotoExtension } from "./by-name.js";
export { AUDIT_CHECKS, CatalogAudit, OPT_IN_CHECKS, folderCounts, readPublished } from "./audit.js";
export type { AuditCheck, AuditFinding } from "./audit.js";
export { TURNS } from "./rotation.js";
export type { Turn } from "./rotation.js";
export { GPS_TOLERANCE, gpsLeft, gpsNotTaken } from "./gps.js";
export type { Gps, GpsState, GpsWant } from "./gps.js";
export { MAX_KEYWORDS, MAX_KEYWORDS_WRITTEN, MAX_KEYWORD_LENGTH, MAX_KEYWORD_PATH_LENGTH, MAX_PHOTOS, writeEach } from "./write.js";
export type { Failed, PhotoWrite, WriteResult } from "./write.js";
export {
  CALL_BUDGET_MS,
  EXPORT_PHOTO_TIMEOUT_MS,
  IMPORT_PHOTO_TIMEOUT_MS,
  MAX_COLLECTION_PHOTOS,
  MAX_EXPORT_PHOTOS,
  PHOTO_EXTENSIONS,
  defaultExportDir,
  expandHome,
  importFiles,
  isJpeg,
  isAbsoluteFolder,
  PlaceError,
  placeExport,
} from "./files.js";
export type { OnExisting, Placed } from "./files.js";
export { COLOR_SPACES, iccName, isProfileOf, pictureFacts, type ColorSpace, type PictureFacts } from "./icc.js";
export { FORMAT_NAMES, isCheckedFormat, writtenFormat } from "./export-format.js";
export { MAX_FAVORITES, MAX_LIST_LENGTH, listedNames, recordedFiles, type ListedName, type Recorded } from "./favorites.js";
export { oldSidecars, type OldSidecar } from "./old-sidecars.js";
export { exportRecordSchema, fileRows, newRun, readExportRecords, writeExportRecord, type ExportRecord, type RecordPhoto, type RecordRun } from "./export-record.js";
export { newestExports, type ExportedFile, type FoundExports } from "./export-record-read.js";
export { copyForImport, sidecarCopies, sidecarsOf } from "./import-copy.js";
export { MAX_SIDECAR_BYTES, SidecarError, readSidecars, type RawSidecars } from "./sidecar-file.js";
export { listForImport } from "./raw-jpeg.js";
export { MAX_CHOSEN, chosenFiles, relativeName } from "./chosen.js";
export type { ImportListing } from "./raw-jpeg.js";
export { TEMPLATE_TOKENS, captureDate, expandTemplate, importDestination, readCaptureDate, readExposure, templateProblem } from "./capture-date.js";
export type { CaptureDate, Exposure, ImportTemplates } from "./capture-date.js";
export { captureSeconds, datesOnce, joinsPrevious } from "./stack-groups.js";
export type { DateOf } from "./stack-groups.js";
