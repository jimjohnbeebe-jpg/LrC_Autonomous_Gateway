-- fill_mark { photo_uuid, field = "rating" | "flag" | "label", value } (GitHub issue #404, first slice): writes one mark
-- only when the photo has none, for lr_set_rating, lr_set_flag and lr_set_color_label with protection_mode
-- "fill_empty_fields" (engine\src\mcp\fill-mark.ts). A command of its own, so that a plugin without it refuses the mode
-- (unknown_command) and never overwrites; set_rating, set_flag and set_color_label are unchanged.
--
-- Answers as they do, { uuid, filename, before, after, write_error, after_error }, plus status = "already_marked" when the
-- photo holds another value: then nothing was written and `before` is that value.
--
-- The mark is read again inside the write gate, right before the write: the gate can take Gate.WAIT_SECONDS to come, and a
-- mark the user sets meanwhile is kept. DevelopTools.setApproved compares in the gate the same way. The read before it only
-- spares a marked photo the wait for the gate. That getRawMetadata answers inside a write gate with a mark set while the gate
-- was awaited is [unverified] until Jim's run (docs\reports\phase11\MARKS-404.md).

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Photos = require 'Photos'

local Marks = {}

-- The label's color name, "none" for no label. A label outside the active color label set reads "white" [handle: SDK 16.1
-- LrPhoto.html, getRawMetadata colorNameForLabel, "Returns 'white' for a non-empty label that does not match the active color
-- label set"]. What an older Lightroom reads for one is [unverified], so a label text (getFormattedMetadata "label", "The
-- name of assigned color label" [handle: LrPhoto.html]) counts as "white" too when no color comes with it.
local function labelOf(photo)
    local name = Photos.labelName(photo:getRawMetadata("colorNameForLabel"))
    if name == "none" and (photo:getFormattedMetadata("label") or "") ~= "" then return "white" end
    return name
end

-- Keys and empty values as set_rating (Library.lua), set_flag and set_color_label (Metadata.lua) use them.
local MARKS = {
    rating = { key = "rating", gate = "AVG set rating", empty = 0, values = { [0] = true, true, true, true, true, true },
        read = function(photo) return photo:getRawMetadata("rating") or 0 end },
    flag = { key = "pickStatus", gate = "AVG set flag", empty = 0, values = { [-1] = true, [0] = true, [1] = true },
        read = function(photo) return photo:getRawMetadata("pickStatus") or 0 end },
    label = { key = "colorNameForLabel", gate = "AVG set color label", empty = "none", read = labelOf,
        values = { red = true, yellow = true, green = true, blue = true, purple = true, none = true } },
}

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

function Marks.fill(payload)
    local mark, value = MARKS[payload.field], payload.value
    if not mark then return fail("bad_request", "field must be rating, flag or label") end
    if value == nil or not mark.values[value] then return fail("bad_request", tostring(value) .. " is not a value of " .. payload.field) end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end

    local function read()
        local ok, now
        catalog:withReadAccessDo(function() ok, now = LrTasks.pcall(mark.read, photo) end)
        if ok then return now end
        return nil, tostring(now)
    end
    local function kept(now)
        return { uuid = d.uuid, filename = d.filename, before = now, after = now, status = now ~= value and "already_marked" or nil }
    end

    local now, err = read()
    if now == nil then return fail("read_failed", payload.field .. ": " .. err, true) end
    if now ~= mark.empty or value == mark.empty then return kept(now) end

    local before, busy
    local ok, raised = LrTasks.pcall(function()
        local _
        _, busy = Gate.write(catalog, mark.gate, function()
            before = mark.read(photo)
            if before == mark.empty then photo:setRawMetadata(mark.key, value) end
        end)
    end)
    if before == nil then -- the gate never came, or the read in it raised: nothing was written
        if busy then return nil, busy end
        return fail("read_failed", payload.field .. ": " .. tostring(raised), true)
    end
    if before ~= mark.empty then return kept(before) end
    local after, afterErr = read()
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, after_error = afterErr,
        write_error = not ok and tostring(raised) or nil }
end

return Marks
