-- Catalog metadata commands (plugin 0.22.0; GitHub issues #111, #112, #139 gap 4), one photo per
-- command, as Library.lua's writes; the engine loops (engine\src\mcp\tools-metadata.ts).
--
-- set_flag { photo_uuid, flag }: the pick flag, 1 picked, -1 rejected, 0 none.
-- set_iptc { photo_uuid, title, caption, headline }: each field optional; "" empties it.
--   Both are written in a named write gate and read back, as set_rating; a photo that already holds
--   what was asked is not written. Once `before` is read the command answers ok (`write_error`,
--   `after_error`), as Library.lua's `written` does.
-- get_metadata { photo_uuid }: title, caption, headline, flag, keywords (paths), gps and the stack.
--
-- What S11 observed on Lightroom 15.6 [handle: docs\reports\phase8.5\S11.md "Observed (Jim)", the
-- results file docs\reports\phase8.5\S11\s11_2026-10-12T18-30-29.json]:
--   * setRawMetadata("pickStatus", 1 | -1 | 0) took each value and getRawMetadata read it back;
--   * setRawMetadata took "title", "caption" and "headline", getFormattedMetadata read them back, and
--     writing "" emptied them (its put-back);
--   * the stack keys read on a photo in a stack of 2. A plugin cannot stack photos already in the
--     catalog: no SDK call does [handle: S11.md "Pre-run findings", modules\LrPhoto.html and
--     modules\LrSelection.html of the SDK 15.2 reference], so there is no stack write here.
-- pickStatus read nil is taken as 0, and a text field read nil as "" [inference: S11 read the photo's
-- unset fields as 0 and empty]. What the stack keys read on a photo outside a stack is [unverified]:
-- isInStackInFolder not true gives `stack` false.
--
-- Plugin 1.5.0 (GitHub issue #218 rows 2-4): set_iptc also takes creator, copyright and the IPTC location
-- (location is the sublocation, city, stateProvince, country, isoCountryCode) and, from Lightroom Classic
-- 13.2 (Needs.release), the accessibility texts altTextAccessibility and extDescrAccessibility; the SDK
-- lists every one under getFormattedMetadata and setRawMetadata [handle: D:\Developer\LightRoom Classic Dev
-- Kit\API Reference\modules\LrPhoto.html]. Upstream writes the same keys [upstream claim:
-- Automaat/lightroom-mcp@1040453 plugin/LightroomMCP.lrplugin/HandlerMetadata.lua:357-438]. Whether Lightroom
-- keeps each as written is [unverified] until Jim's catalog:check; the read-back shows it.
-- Issue #309 group 1: set_iptc also takes rightsUsageTerms, copyrightInfoUrl and creatorUrl; LrPhoto.html lists
-- them under getFormattedMetadata and setRawMetadata. Lightroom kept each as written
--   [handle: docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1].
-- set_color_label { photo_uuid, label }: setRawMetadata("colorNameForLabel", "red" | ... | "none"), read
--   back with getRawMetadata [handle: LrPhoto.html, setRawMetadata and getRawMetadata colorNameForLabel],
--   written and read back as set_flag.
-- get_metadata adds every text field, the label, rating, capture_time, path, copy_name and virtual_copy.
-- Issue #212: get_metadata reads them with one batch call per kind (partsBatched), the part-by-part reads
-- kept as its fallback; the set_* commands still read one value in a read gate.
-- Issue #309: get_metadata adds last_edit, getRawMetadata("lastEditTime"), "seconds since midnight GMT January 1, 2001"
-- [handle: LrPhoto.html getRawMetadata], and catalog_path; with `expect_catalog`, another catalog open is refused with
-- wrong_catalog before the photo is looked up.
-- Issue #309 group 3: capture_seconds, getRawMetadata("dateTimeOriginal"), counted the same way [handle: LrPhoto.html
-- getRawMetadata], false for none; capture_time is text in the user's own date format. A photo without one is [unverified].
-- Issue #336: exposure { shutter_speed (seconds), aperture, iso, bias (EV) }, getRawMetadata's shutterSpeed, aperture,
-- isoSpeedRating and exposureBias, all numbers [handle: LrPhoto.html getRawMetadata]; a part the photo has not got is left
-- out, false for none.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local KeywordTree = require 'KeywordTree'
local Log = require 'Log'
local Needs = require 'Needs'
local Photos = require 'Photos'

local Metadata = {}

-- The text fields; the SDK lists them under getFormattedMetadata, not getRawMetadata [handle: SDK
-- 15.2 API Reference, modules\LrPhoto.html, the two key lists; S11.md "Pre-run findings"].
Metadata.TEXT_FIELDS = { "title", "caption", "headline", "creator", "copyright", "location", "city", "stateProvince",
    "country", "isoCountryCode", "rightsUsageTerms", "copyrightInfoUrl", "creatorUrl" }
-- From Lightroom Classic 13.2 (plugin 1.5.0).
Metadata.ACCESSIBILITY = { "altTextAccessibility", "extDescrAccessibility" }
-- Issue #359, set_iptc's further fields: contact, job, content and releases, "(string)" each under getFormattedMetadata
-- and setRawMetadata [handle: https://lrc.mcor.dev/modules/LrPhoto.html, read 2026-12-28]. get_metadata sends only those
-- that hold text, and set_iptc's `before` and `after` only those it was given. Which of them Lightroom keeps as written
-- is [unverified] until metadata:check; the read-back shows it.
Metadata.EXTENDED = { "creatorJobTitle", "creatorAddress", "creatorCity", "creatorStateProvince", "creatorPostalCode",
    "creatorCountry", "creatorPhone", "creatorEmail", "jobIdentifier", "instructions", "provider", "source",
    "descriptionWriter", "dateCreated", "event", "personShown", "nameOfOrgShown", "codeOfOrgShown", "scene",
    "iptcSubjectCode", "intellectualGenre", "modelReleaseStatus", "modelReleaseID", "propertyReleaseStatus",
    "propertyReleaseID", "modelAge", "minorModelAge", "additionalModelInfo" }
-- 'unknown', 'copyrighted' or 'public domain' [handle: the LrPhoto page above, getRawMetadata and setRawMetadata], read
-- unformatted. There is a report that Lightroom drops 'copyrighted' [upstream claim, issue #359].
Metadata.COPYRIGHT_STATE = "copyrightState"
Metadata.LABELS = { red = true, yellow = true, green = true, blue = true, purple = true, none = true }

local function accessible()
    return Needs.release("Accessibility text", 13, 2)
end

-- The alt text's key, or nil on a Lightroom without it (Audit.lua).
function Metadata.altTextKey()
    if accessible() then return Metadata.ACCESSIBILITY[1] end
    return nil
end

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function written(fn)
    local ok, err = LrTasks.pcall(fn)
    if not ok then return tostring(err) end
    return nil
end

-- Reads `fn(photo)` in a read gate. Returns the value, or nil plus the error text.
local function readIn(catalog, fn)
    local ok, value
    catalog:withReadAccessDo(function() ok, value = LrTasks.pcall(fn) end)
    if not ok then return nil, tostring(value) end
    return value
end

local function flagOf(catalog, photo)
    return readIn(catalog, function() return photo:getRawMetadata("pickStatus") or 0 end)
end

-- The text fields as strings ("" for none), the accessibility ones only on 13.2 or later, and those of EXTENDED and the
-- copyright state that `also` (a set of keys) names; or nil plus the error.
local function textOf(catalog, photo, also)
    local withAccessibility = accessible()
    return readIn(catalog, function()
        local out = {}
        for _, key in ipairs(Metadata.TEXT_FIELDS) do out[key] = photo:getFormattedMetadata(key) or "" end
        if withAccessibility then
            for _, key in ipairs(Metadata.ACCESSIBILITY) do out[key] = photo:getFormattedMetadata(key) or "" end
        end
        for key in pairs(also or {}) do
            if key == Metadata.COPYRIGHT_STATE then out[key] = photo:getRawMetadata(key) or "unknown"
            else out[key] = photo:getFormattedMetadata(key) or "" end
        end
        return out
    end)
end

-- EXTENDED and the copyright state as get_metadata sends them, from `formatted` and `raw` (SDK key -> value): only what says something.
local function extendedFrom(formatted, raw)
    local out = {}
    for _, key in ipairs(Metadata.EXTENDED) do
        local v = formatted(key)
        if v ~= nil and v ~= "" then out[key] = tostring(v) end
    end
    local state = raw(Metadata.COPYRIGHT_STATE)
    if type(state) == "string" and state ~= "unknown" then out[Metadata.COPYRIGHT_STATE] = state end
    return out
end

-- The label's text, for the write journal (issue #418); nil when it cannot be read.
local function labelTextOf(catalog, photo)
    local text = readIn(catalog, function() return photo:getFormattedMetadata("label") or "" end)
    return text
end

-- The colour label's name ("none" for none; nil and Lightroom's "gray" read as "none", Photos.labelName).
local function labelOf(catalog, photo)
    return readIn(catalog, function() return Photos.labelName(photo:getRawMetadata("colorNameForLabel")) end)
end

Metadata.textOf = textOf -- MetadataPresets.lua's fallback read

function Metadata.setFlag(payload)
    local flag = payload.flag
    if flag ~= 1 and flag ~= 0 and flag ~= -1 then return fail("bad_request", "flag must be 1 (picked), 0 (none) or -1 (rejected)") end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = flagOf(catalog, photo)
    if before == nil then return fail("read_failed", "pickStatus: " .. err, true) end
    local writeErr
    if before ~= flag then
        writeErr = written(function()
            Gate.run(catalog, "AVG set flag", function()
                before = photo:getRawMetadata("pickStatus") or 0 -- again, as Library.setRating (issue #418)
                if before ~= flag then photo:setRawMetadata("pickStatus", flag) end
            end)
        end)
    end
    local after, afterErr = flagOf(catalog, photo)
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, write_error = writeErr, after_error = afterErr }
end

local function wanted(payload, keys, want)
    local any = false
    for _, key in ipairs(keys) do
        local v = payload[key]
        if v ~= nil and type(v) ~= "string" then return nil, key .. " must be a string" end
        if v ~= nil then want[key], any = v, true end
    end
    return any
end

function Metadata.setIptc(payload)
    local want = {}
    local any, why = wanted(payload, Metadata.TEXT_FIELDS, want)
    local anyAccessible, why2 = wanted(payload, Metadata.ACCESSIBILITY, want)
    local also = {}
    local anyMore, why3 = wanted(payload, { Metadata.COPYRIGHT_STATE, unpack(Metadata.EXTENDED) }, also)
    if any == nil or anyAccessible == nil or anyMore == nil then return fail("bad_request", why or why2 or why3) end
    for key, v in pairs(also) do want[key] = v end
    if anyAccessible then
        local ok, refused = accessible()
        if not ok then return nil, refused end
    end
    if not any and not anyAccessible and not anyMore then return fail("bad_request", "give at least one text field") end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = textOf(catalog, photo, also)
    if not before then return fail("read_failed", "title, caption, headline: " .. err, true) end
    local changes = {}
    for key, v in pairs(want) do
        if before[key] ~= v then changes[key] = v end
    end
    local writeErr
    if next(changes) then
        writeErr = written(function()
            Gate.run(catalog, "AVG set IPTC", function()
                for key, v in pairs(changes) do photo:setRawMetadata(key, v) end
            end)
        end)
    end
    local after, afterErr = textOf(catalog, photo, also)
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, write_error = writeErr, after_error = afterErr }
end

function Metadata.setColorLabel(payload)
    local label = payload.label
    if type(label) ~= "string" or not Metadata.LABELS[label] then return fail("bad_request", "label must be red, yellow, green, blue, purple or none") end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = labelOf(catalog, photo)
    if before == nil then return fail("read_failed", "colorNameForLabel: " .. err, true) end
    local beforeText = labelTextOf(catalog, photo)
    local writeErr
    if before ~= label then
        writeErr = written(function()
            Gate.run(catalog, "AVG set color label", function()
                before = Photos.labelName(photo:getRawMetadata("colorNameForLabel")) -- again, as Library.setRating (issue #418)
                beforeText = photo:getFormattedMetadata("label") or ""
                if before ~= label then photo:setRawMetadata("colorNameForLabel", label) end
            end)
        end)
    end
    local after, afterErr = labelOf(catalog, photo)
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, before_text = beforeText, after_text = labelTextOf(catalog, photo),
        write_error = writeErr, after_error = afterErr }
end

-- The photo's stack: false outside one, else { position, count, collapsed, top_uuid }. The keys are
-- getRawMetadata's [handle: S11.md "Pre-run findings"; read in S11 on a photo in a stack of 2].
local function stackOf(catalog, photo)
    return readIn(catalog, function()
        if photo:getRawMetadata("isInStackInFolder") ~= true then return false end
        local top = photo:getRawMetadata("topOfStackInFolderContainingPhoto")
        return {
            position = photo:getRawMetadata("stackPositionInFolder"),
            count = photo:getRawMetadata("countStackInFolderMembers"),
            collapsed = photo:getRawMetadata("stackInFolderIsCollapsed") == true,
            top_uuid = top and top:getRawMetadata("uuid") or nil,
        }
    end)
end
Metadata.stackOf = stackOf -- Import.photo reads a photo it stacked (plugin 1.9.0, issue #139)

-- The exposure settings from `get` (SDK key -> value), or false when it gives none.
local EXPOSURE_KEYS = { shutter_speed = "shutterSpeed", aperture = "aperture", iso = "isoSpeedRating", bias = "exposureBias" }
local function exposureFrom(get)
    local out = {}
    for name, key in pairs(EXPOSURE_KEYS) do
        local v = get(key)
        if type(v) == "number" then out[name] = v end
    end
    return next(out) and out or false
end

-- get_metadata's parts, each read on its own (the reads before issue #212, now the fallback): `parts` holds
-- path, text, flag, label, keywords, gps and stack; a part that fails is left out and named in `errors`.
local function partsOneByOne(catalog, photo)
    local parts, errors = {}, {}
    local function take(name, label, value, err)
        if value ~= nil then parts[name] = value else errors[#errors + 1] = label .. ": " .. tostring(err) end
    end
    parts.path = readIn(catalog, function() return photo:getRawMetadata("path") end)
    parts.last_edit = readIn(catalog, function() return photo:getRawMetadata("lastEditTime") end)
    take("capture_seconds", "dateTimeOriginal", readIn(catalog, function() return photo:getRawMetadata("dateTimeOriginal") or false end))
    take("exposure", "exposure", readIn(catalog, function()
        return exposureFrom(function(key) return photo:getRawMetadata(key) end)
    end))
    take("text", "title, caption, headline", textOf(catalog, photo))
    take("flag", "pickStatus", flagOf(catalog, photo))
    take("label", "colorNameForLabel", labelOf(catalog, photo))
    local keywords, keywordsErr = KeywordTree.ofPhoto(catalog, photo)
    take("keywords", "keywords", keywords and keywords.paths, keywordsErr)
    take("gps", "gps", Photos.gpsOf(catalog, photo))
    take("stack", "stack", stackOf(catalog, photo))
    take("altitude", "gpsAltitude", readIn(catalog, function() return photo:getRawMetadata("gpsAltitude") or false end))
    take("direction", "gpsImgDirection", readIn(catalog, function() return photo:getRawMetadata("gpsImgDirection") or false end))
    take("extended", "extended IPTC", readIn(catalog, function()
        return extendedFrom(function(key) return photo:getFormattedMetadata(key) end, function(key) return photo:getRawMetadata(key) end)
    end))
    return parts, errors
end

local STACK_KEYS = { "isInStackInFolder", "topOfStackInFolderContainingPhoto", "stackPositionInFolder",
    "countStackInFolderMembers", "stackInFolderIsCollapsed" }

-- The same parts from one batchGetRawMetadata and one batchGetFormattedMetadata call on the photo, outside any
-- gate (issue #212; Photos.describePage says why, with its handles), instead of seven read gates and about 20
-- getters each in an LrTasks.pcall. Returns parts, errors (the keywords' paths and the stack's top uuid can fail
-- on their own), or nil plus the error when a batch call raises or gives no row with a path, so that
-- getMetadata reads part by part instead of returning made-up defaults.
local function partsBatched(catalog, photo)
    local textKeys = { unpack(Metadata.TEXT_FIELDS) }
    if accessible() then for _, key in ipairs(Metadata.ACCESSIBILITY) do textKeys[#textKeys + 1] = key end end
    local formattedKeys = { unpack(textKeys) }
    for _, key in ipairs(Metadata.EXTENDED) do formattedKeys[#formattedKeys + 1] = key end
    local rawKeys = { "gpsAltitude", "gpsImgDirection", Metadata.COPYRIGHT_STATE, "path", "lastEditTime", "dateTimeOriginal", "pickStatus", "colorNameForLabel", "keywords", "gps",
        "shutterSpeed", "aperture", "isoSpeedRating", "exposureBias", unpack(STACK_KEYS) }
    local ok, raw, formatted = LrTasks.pcall(function()
        return (catalog:batchGetRawMetadata({ photo }, rawKeys) or {})[photo] or {},
            (catalog:batchGetFormattedMetadata({ photo }, formattedKeys) or {})[photo] or {}
    end)
    if not ok then return nil, tostring(raw) end
    if raw.path == nil then return nil, "no batch row with a path" end
    local parts, errors = { path = raw.path, last_edit = raw.lastEditTime, capture_seconds = raw.dateTimeOriginal or false, text = {}, flag = raw.pickStatus or 0, label = Photos.labelName(raw.colorNameForLabel),
        gps = Photos.position(raw.gps) or false, exposure = exposureFrom(function(key) return raw[key] end), stack = false,
        altitude = raw.gpsAltitude or false, direction = raw.gpsImgDirection or false,
        extended = extendedFrom(function(key) return formatted[key] end, function(key) return raw[key] end) }, {}
    for _, key in ipairs(textKeys) do parts.text[key] = formatted[key] or "" end
    local keywords, keywordsErr = KeywordTree.listed(raw.keywords)
    if keywords then parts.keywords = keywords.paths else errors[#errors + 1] = "keywords: " .. keywordsErr end
    if raw.isInStackInFolder == true then
        local top = raw.topOfStackInFolderContainingPhoto
        local okTop, topRaw = LrTasks.pcall(function() return top and (catalog:batchGetRawMetadata({ top }, { "uuid" }) or {})[top] end)
        parts.stack = { position = raw.stackPositionInFolder, count = raw.countStackInFolderMembers,
            collapsed = raw.stackInFolderIsCollapsed == true, top_uuid = okTop and topRaw and topRaw.uuid or nil }
        if not okTop then errors[#errors + 1] = "stack top: " .. tostring(topRaw) end
    end
    return parts, errors
end

-- A part that fails is left out and named in `errors`, and the rest is still returned.
function Metadata.getMetadata(payload)
    local catalog = LrApplication.activeCatalog()
    local okPath, catalogPath = LrTasks.pcall(function() return catalog:getPath() end)
    if not okPath or type(catalogPath) ~= "string" then catalogPath = nil end
    local expected = payload.expect_catalog
    if expected ~= nil and (catalogPath == nil or KeywordTree.fold(tostring(expected)) ~= KeywordTree.fold(catalogPath)) then
        return fail("wrong_catalog", "the catalog open in Lightroom is " .. (catalogPath or "unknown") .. ", not " .. tostring(expected))
    end
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local out = { uuid = d.uuid, filename = d.filename, rating = d.rating or 0, capture_time = d.capture_time,
        copy_name = d.copy_name, virtual_copy = d.is_virtual_copy == true, edit_protected = d.edit_protected }
    local parts, errors = partsBatched(catalog, photo)
    if not parts then
        Log.warn("get_metadata: the batch read failed, reading part by part: " .. tostring(errors))
        parts, errors = partsOneByOne(catalog, photo)
    end
    out.path, out.last_edit, out.catalog_path = parts.path, parts.last_edit, catalogPath
    out.capture_seconds, out.exposure = parts.capture_seconds, parts.exposure
    for key, v in pairs(parts.extended or {}) do out[key] = v end
    for key, v in pairs(parts.text or {}) do out[key] = v end
    out.gps_altitude, out.gps_direction = parts.altitude, parts.direction
    out.flag, out.label, out.keywords, out.gps, out.stack = parts.flag, parts.label, parts.keywords, parts.gps, parts.stack
    if #errors > 0 then out.errors = errors end
    return out
end

return Metadata
