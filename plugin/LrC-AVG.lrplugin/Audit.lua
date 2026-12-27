-- audit_photos { offset, limit, seconds, reads, watch } (GitHub issue #309 group 4): facts about a page of the whole
-- catalog's photos, read only. The engine decides what is a finding (engine\src\library\audit.ts). From upstream's
-- audit_catalog [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin\LightroomMCP.lrplugin\HandlerAudit.lua], rewritten.
--   -> { catalog_path, count, photos = { { uuid, filename, copy_name, virtual_copy, video, <facts> } } }
-- `photos` are those from `offset` on, in catalog:getAllPhotos()'s order: at most `limit`, fewer when `seconds` are over,
-- at least one. A photo whose uuid Lightroom did not give is { unreadable = true }, so that the engine can go on by count.
-- `reads` names the facts wanted: { original, smart_preview, rights, alt_text, gps, ai_masks }. A fact that could not be
-- read is left out, which is not the same as false:
--   original       the file is at the photo's path now (LrFileUtils.exists; "The current path to the photo file if
--                  available; otherwise, the last known path")
--   smart_preview  "present" or "absent" (SmartPreviews.state); left out for a video, as is ai_masks
--   copyright, usage_terms, alt_text   the field holds a text; alt_text from Lightroom Classic 13.2
--   gps            there is a position; the position itself is not sent
--   ai_pending, ai_failed   how many AI mask parts have no result yet, or an ErrorReason (Pending.aiParts; `watch`: the
--                  engine's aiWatch, so no SDK key is written here)
--
-- SDK: batchGetRawMetadata and batchGetFormattedMetadata take the getRawMetadata and getFormattedMetadata keys [handle:
-- API Reference\modules\LrCatalog.html]; path, fileFormat, smartPreviewInfo, gps, isVirtualCopy, uuid, and the formatted
-- keys, are on LrPhoto.html. Outside any gate, as Photos.describePage says; the develop settings are read inside one, as
-- Pending.lua reads them.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrFileUtils = import 'LrFileUtils'
local LrTasks = import 'LrTasks'

local Log = require 'Log'
local Metadata = require 'Metadata'
local Pending = require 'Pending'
local Photos = require 'Photos'
local SmartPreviews = require 'SmartPreviews'

local Audit = {}

Audit.MAX_PAGE, Audit.MAX_SECONDS = 1000, 20
-- Photos per batch call [inference: the figure]; the time is looked at between batches, and between photos in one.
Audit.BATCH = 50
-- Lightroom gets its turn (PRD NFR-1) after this long, not after every photo: a page is up to 1000 cheap reads
-- [inference: the figure; describePage yields every 100 photos].
local TURN_SECONDS = 0.05

local READS = { original = true, path = true, smart_preview = true, rights = true, alt_text = true, gps = true, ai_masks = true }

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function wholeNumber(v, min, max)
    return type(v) == "number" and v == math.floor(v) and v >= min and (max == nil or v <= max)
end

local function holdsText(v) return type(v) == "string" and v:find("%S") ~= nil end

-- { [photo] = { raw, formatted } } of `photos`; when the batch raises, each is asked alone, so one bad photo costs one row.
local function readRows(catalog, photos, rawKeys, formattedKeys, rows)
    local ok, raw, formatted = LrTasks.pcall(function()
        return catalog:batchGetRawMetadata(photos, rawKeys) or {}, catalog:batchGetFormattedMetadata(photos, formattedKeys) or {}
    end)
    if ok then
        for _, photo in ipairs(photos) do rows[photo] = { raw = raw[photo], formatted = formatted[photo] } end
    elseif #photos > 1 then
        Log.warn("audit: a batch read of " .. #photos .. " photos failed, reading them one by one: " .. tostring(raw))
        for _, photo in ipairs(photos) do
            LrTasks.yield() -- PRD NFR-1
            readRows(catalog, { photo }, rawKeys, formattedKeys, rows)
        end
    end
    return rows
end

local function aiParts(catalog, photo, watch)
    local ok, settings
    catalog:withReadAccessDo(function() ok, settings = LrTasks.pcall(photo.getDevelopSettings, photo) end)
    if not ok or type(settings) ~= "table" then return nil, nil end
    return Pending.aiParts(settings, watch)
end

local function factsOf(catalog, photo, row, want, altTextKey, watch)
    local raw, formatted = row and row.raw, row and row.formatted
    if type(raw) ~= "table" or type(raw.uuid) ~= "string" then return { unreadable = true } end
    local video = raw.fileFormat == "VIDEO"
    local out = { uuid = raw.uuid, virtual_copy = raw.isVirtualCopy == true, video = video or nil }
    if want.original and type(raw.path) == "string" and raw.path ~= "" then
        local ok, exists = LrTasks.pcall(LrFileUtils.exists, raw.path)
        if ok then out.original = exists == "file" end
    end
    if (want.path or out.original == false) and type(raw.path) == "string" and raw.path ~= "" then out.path = raw.path end
    if want.smart_preview then
        local state = SmartPreviews.state(raw.fileFormat, raw.smartPreviewInfo)
        if state == "present" or state == "absent" then out.smart_preview = state end
    end
    if want.gps then out.gps = Photos.position(raw.gps) ~= nil end
    if want.ai_masks and not video then out.ai_pending, out.ai_failed = aiParts(catalog, photo, watch) end
    if type(formatted) == "table" then
        out.filename, out.copy_name = formatted.fileName, formatted.copyName
        if want.rights then out.copyright, out.usage_terms = holdsText(formatted.copyright), holdsText(formatted.rightsUsageTerms) end
        if altTextKey then out.alt_text = holdsText(formatted[altTextKey]) end
    end
    return out
end

local function wanted(reads)
    if type(reads) ~= "table" then return nil end
    local want = {}
    for _, name in ipairs(reads) do
        if not READS[name] then return nil end
        want[name] = true
    end
    return want
end

function Audit.photos(payload)
    local offset, limit, seconds = payload.offset, payload.limit, payload.seconds
    if not wholeNumber(offset, 0) or not wholeNumber(limit, 1, Audit.MAX_PAGE) or not wholeNumber(seconds, 1, Audit.MAX_SECONDS) then
        return fail("bad_request", "offset must be a whole number from 0, limit from 1 to " .. Audit.MAX_PAGE .. ", seconds from 1 to " .. Audit.MAX_SECONDS)
    end
    local want = wanted(payload.reads)
    if not want then return fail("bad_request", "reads must list original, path, smart_preview, rights, alt_text, gps or ai_masks") end
    if want.ai_masks and type(payload.watch) ~= "table" then return fail("bad_request", "ai_masks needs watch") end
    local altTextKey = want.alt_text and Metadata.altTextKey() or nil

    local rawKeys, formattedKeys = { "uuid", "isVirtualCopy", "fileFormat" }, { "fileName", "copyName" }
    if want.original or want.path then rawKeys[#rawKeys + 1] = "path" end
    if want.smart_preview then rawKeys[#rawKeys + 1] = "smartPreviewInfo" end
    if want.gps then rawKeys[#rawKeys + 1] = "gps" end
    if want.rights then formattedKeys[#formattedKeys + 1], formattedKeys[#formattedKeys + 2] = "copyright", "rightsUsageTerms" end
    if altTextKey then formattedKeys[#formattedKeys + 1] = altTextKey end

    local ends = LrDate.currentTime() + seconds
    local catalog = LrApplication.activeCatalog()
    local all = catalog:getAllPhotos() or {}
    local out, last, turn = {}, math.min(offset + limit, #all), LrDate.currentTime()
    for first = offset + 1, last, Audit.BATCH do
        if #out > 0 and LrDate.currentTime() >= ends then break end
        local photos = {}
        for i = first, math.min(first + Audit.BATCH - 1, last) do photos[#photos + 1] = all[i] end
        local rows = readRows(catalog, photos, rawKeys, formattedKeys, {})
        for _, photo in ipairs(photos) do
            local now = LrDate.currentTime()
            if #out > 0 and now >= ends then break end
            if now - turn >= TURN_SECONDS then
                LrTasks.yield()
                turn = LrDate.currentTime()
            end
            out[#out + 1] = factsOf(catalog, photo, rows[photo], want, altTextKey, payload.watch)
        end
    end
    return { catalog_path = catalog:getPath(), count = #all, photos = out }
end

return Audit
