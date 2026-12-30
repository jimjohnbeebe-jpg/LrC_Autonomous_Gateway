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

-- Issue #418: a label also answers before_text and after_text, its text, which the write journal keeps: two labels outside
-- the active set both read "white". MarksUndo.lua takes marks back.
--
-- mark_unmarked { photo_uuid, field, value, own = { rating, flag, label, label_text } } (issue #419): as fill_mark, but the
-- photo is left alone when it holds ANY rating, flag or label. `own` names the marks that LrC-AVG made in the same cull
-- (engine\src\mcp\own-marks.ts); one the photo still holds as named does not count, and one of the field asked for is
-- replaced. status = "already_marked" comes with `marks`, all three as the photo holds them.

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

Marks.KINDS = { "rating", "flag", "label" }
Marks.MARKS = MARKS

-- Inside a write gate. No stars is nil: Lightroom 16.1 refused 0 with "Invalid rating: 0", in the write gate, so that a flag
-- written with it stayed too [handle: docs\reports\phase11\UNDO-MARKS-418.md "Observed", 2026-12-30], as in Library.lua setRating.
function Marks.put(photo, field, value)
    if field == "rating" and value == 0 then value = nil end
    photo:setRawMetadata(MARKS[field].key, value)
end

-- The label's text, "" for none; nil for a mark that has no text.
function Marks.textOf(field, photo)
    if field ~= "label" then return nil end
    return photo:getFormattedMetadata("label") or ""
end

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- What the photo holds of `kinds`: { [kind] = value, label_text = ... }. Raises when a read does.
local function holds(photo, kinds)
    local out = {}
    for _, kind in ipairs(kinds) do
        out[kind] = MARKS[kind].read(photo)
        if kind == "label" then out.label_text = Marks.textOf(kind, photo) end
    end
    return out
end

-- Whether `now` has a mark that is not named in `own`.
local function marked(now, kinds, own)
    for _, kind in ipairs(kinds) do
        local ours = own[kind] ~= nil and now[kind] == own[kind]
            and (kind ~= "label" or own.label_text == nil or own.label_text == now.label_text)
        if now[kind] ~= MARKS[kind].empty and not ours then return true end
    end
    return false
end

-- Writes `value` unless the photo has a mark of `kinds` that is not in `own`, read again in the write gate.
local function writeUnless(payload, kinds, own)
    local field, value = payload.field, payload.value
    local mark = MARKS[field]
    if not mark then return fail("bad_request", "field must be rating, flag or label") end
    if value == nil or not mark.values[value] then return fail("bad_request", tostring(value) .. " is not a value of " .. field) end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end

    local function read()
        local ok, now
        catalog:withReadAccessDo(function() ok, now = LrTasks.pcall(holds, photo, kinds) end)
        if ok then return now end
        return nil, tostring(now)
    end
    local function answer(before, after)
        return { uuid = d.uuid, filename = d.filename, before = before[field], after = after and after[field],
            before_text = field == "label" and before.label_text or nil, after_text = field == "label" and after and after.label_text or nil }
    end
    local function kept(now)
        local r = answer(now, now)
        if marked(now, kinds, own) and (#kinds > 1 or now[field] ~= value) then
            r.status = "already_marked"
            if #kinds > 1 then r.marks = { rating = now.rating, flag = now.flag, label = now.label } end
        end
        return r
    end
    local function leave(now) return marked(now, kinds, own) or now[field] == value end

    local now, err = read()
    if now == nil then return fail("read_failed", field .. ": " .. err, true) end
    if leave(now) then return kept(now) end

    local before, busy
    local ok, raised = LrTasks.pcall(function()
        local _
        _, busy = Gate.write(catalog, mark.gate, function()
            before = holds(photo, kinds)
            if not leave(before) then Marks.put(photo, field, value) end
        end)
    end)
    if before == nil then -- the gate never came, or the read in it raised: nothing was written
        if busy then return nil, busy end
        return fail("read_failed", field .. ": " .. tostring(raised), true)
    end
    if leave(before) then return kept(before) end
    local after, afterErr = read()
    local r = answer(before, after)
    r.after_error, r.write_error = afterErr, not ok and tostring(raised) or nil
    return r
end

function Marks.fill(payload)
    return writeUnless(payload, { payload.field }, {})
end

function Marks.unmarked(payload)
    if payload.own ~= nil and type(payload.own) ~= "table" then return fail("bad_request", "own must be a table") end
    return writeUnless(payload, Marks.KINDS, payload.own or {})
end

return Marks
