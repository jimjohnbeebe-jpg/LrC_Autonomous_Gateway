-- ai_status { photo_uuids } (GitHub issue #350): what Lightroom itself says of each photo's AI edits and lock, in the
-- order asked. Reads only. An unknown uuid answers found = false.
--   * photo:isAvailableForEditing(): false while the photo is locked for a background operation, first in 15.3
--     [handle: API Reference\modules\LrPhoto.html isAvailableForEditing, SDK 16.1].
--   * photo:needsUpdateAISettings(): a boolean and, since 16.0, an array of the AI edits with name, ok, hasUpdateButton,
--     isSupported and needsInternetForUpdate; "must be called from within an asynchronous task" [handle: the same page,
--     needsUpdateAISettings]. The array can be empty while the boolean is true [same handle].
-- Both calls are probed as Needs.lua does and run inside LrTasks.pcall, outside any gate, where Lightroom 16.1
-- answered them [handle: docs\reports\phase11\AI-STATUS-350.md "Observed"]. The names are Lightroom's own text and are passed through.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local Needs = require 'Needs'
local Photos = require 'Photos'

local AiStatus = {}

local MAX_PHOTOS = 100
local FIELDS = { ok = "ok", has_update_button = "hasUpdateButton", is_supported = "isSupported",
    needs_internet = "needsInternetForUpdate" }

local function editsOf(list)
    local out = {}
    for _, e in ipairs(list) do
        if type(e) == "table" then
            local row = { name = tostring(e.name) }
            for ours, theirs in pairs(FIELDS) do
                if type(e[theirs]) == "boolean" then row[ours] = e[theirs] end
            end
            out[#out + 1] = row
        end
    end
    return out
end

-- Both calls can raise, and both messages are kept: a raising lock call also means Pending.lua's lock check does nothing.
local function note(row, message)
    row.error = row.error and (row.error .. "; " .. message) or message
end

-- Fills `row` from `photo`; `supported` learns which calls this Lightroom has, so it is all false when no photo was found.
local function read(photo, row, supported, details)
    if Needs.kind(photo, "isAvailableForEditing") == "function" then
        supported.lock = true
        local ok, v = LrTasks.pcall(function() return photo:isAvailableForEditing() end)
        if not ok then note(row, "isAvailableForEditing: " .. tostring(v))
        elseif type(v) == "boolean" then row.available = v end
    end
    if Needs.kind(photo, "needsUpdateAISettings") == "function" then
        supported.needs_update, supported.details = true, details
        local needs, list
        local ok, err = LrTasks.pcall(function() needs, list = photo:needsUpdateAISettings() end)
        if not ok then note(row, "needsUpdateAISettings: " .. tostring(err))
        else
            if type(needs) == "boolean" then row.needs_update = needs end
            if details and type(list) == "table" then row.edits = editsOf(list) end
        end
    end
end

function AiStatus.read(payload)
    local uuids = payload.photo_uuids
    if type(uuids) ~= "table" or #uuids < 1 or #uuids > MAX_PHOTOS then
        return nil, { code = "bad_request", message = "photo_uuids must name 1-" .. MAX_PHOTOS .. " photos", recoverable = false }
    end
    local t0 = LrDate.currentTime()
    local catalog = LrApplication.activeCatalog()
    local details = Needs.release("AI edit status", 16, 0) == true
    local supported = { lock = false, needs_update = false, details = false }
    local photos = {}
    for i, uuid in ipairs(uuids) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local photo, why = Photos.find(catalog, uuid)
        local row = { uuid = tostring(uuid), found = photo ~= nil }
        if photo then
            read(photo, row, supported, details)
        elseif why.code ~= "unknown_photo" then
            row.error = why.message
        end
        photos[#photos + 1] = row
    end
    return { supported = supported, photos = photos, ms = (LrDate.currentTime() - t0) * 1000 }
end

return AiStatus
