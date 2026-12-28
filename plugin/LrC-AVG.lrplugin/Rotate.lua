-- rotate_photo { photo_uuid, direction, turns } (GitHub issue #309): one photo turned a quarter to the "left" or "right"
-- and its orientation read before and after. Upstream's rotate_photos [upstream claim: Automaat/lightroom-mcp@c1cda03
-- plugin\LightroomMCP.lrplugin\HandlerRotation.lua:17-48], rewritten.
--   * photo:rotateLeft() and rotateRight(): "First supported in version 7.4" [handle: API Reference\modules\
--     LrPhoto.html rotateLeft, rotateRight], below LrSdkMinimumVersion 13.0. Upstream refuses them below 11.4, where
--     they turned the whole selection [upstream claim: HandlerRotation.lua:71-76]; 13.0 is above that too.
--   * That page says nothing about a write gate. Upstream calls them without one [upstream claim: HandlerRotation.lua:
--     38-41], and so does this; LrC 16.1 took them so [handle: docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24].
--   * A turn is relative, so it is made once and never again here, also when the call raised or the read-back shows
--     the old orientation: the engine reports what was read.
--   * `turns` is the engine's table for this direction, { [before] = after } (engine\src\library\rotation.ts); a photo
--     whose orientation is not in it is not turned.
-- The orientation is getRawMetadata("orientation") [upstream claim: HandlerRotation.lua:23], which the SDK page does
-- not list; when it raises or gives none, the develop settings' `orientation`, which it does list [handle: LrPhoto.html
-- getDevelopSettings; "AB" in docs\reports\phase0\S5\s5_20260907-_OZ80093.NEF.json:214].

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Locks = require 'Locks'
local Pending = require 'Pending'
local Photos = require 'Photos'

local Rotate = {}

-- How long the read-back waits for the new orientation; upstream waits 0.5 s [upstream claim: HandlerRotation.lua:
-- 43-47], 2 s here since LrC 16.1 showed other writes late [inference: the figure].
local READ_BACK_TRIES, POLL_SECONDS = 20, 0.1

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- The orientation code ("AB", "BC", ...), or nil plus the error.
local function orientationOf(catalog, photo)
    local ok, value
    local function got() return ok and type(value) == "string" and value ~= "" end
    catalog:withReadAccessDo(function()
        ok, value = LrTasks.pcall(photo.getRawMetadata, photo, "orientation")
        if got() then return end
        ok, value = LrTasks.pcall(function() return (photo:getDevelopSettings() or {}).orientation end)
    end)
    if got() then return value end
    return nil, ok and "Lightroom gave no orientation" or tostring(value)
end

local function isVideo(catalog, photo)
    local ok, format
    catalog:withReadAccessDo(function() ok, format = LrTasks.pcall(photo.getRawMetadata, photo, "fileFormat") end)
    return ok and format == "VIDEO"
end

function Rotate.photo(payload)
    local direction, turns = payload.direction, payload.turns
    if direction ~= "left" and direction ~= "right" then return fail("bad_request", "direction must be left or right") end
    if type(turns) ~= "table" then return fail("bad_request", "turns must be a table of orientation codes") end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    if isVideo(catalog, photo) then return fail("unsupported_video", tostring(d.filename) .. " is a video: Lightroom turns photos only") end
    local refused = Pending.refusal(catalog, photo, d.uuid)
    if refused then return nil, refused end
    local before, err = orientationOf(catalog, photo)
    if not before then return fail("read_failed", "orientation: " .. err .. ". The photo was not turned", true) end
    local expected = turns[before]
    if not expected then return fail("unknown_orientation", "the photo's orientation reads " .. before .. ", which this tool does not know. It was not turned") end

    local late = Locks.late(catalog, { photo })
    if late then return nil, late end
    local ok, raised = LrTasks.pcall(function()
        if direction == "left" then photo:rotateLeft() else photo:rotateRight() end
    end)
    local after, afterErr = orientationOf(catalog, photo)
    for _ = 1, READ_BACK_TRIES do
        if after == expected then break end
        LrTasks.sleep(POLL_SECONDS)
        after, afterErr = orientationOf(catalog, photo)
    end
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, after_error = afterErr,
        write_error = not ok and tostring(raised) or nil }
end

return Rotate
