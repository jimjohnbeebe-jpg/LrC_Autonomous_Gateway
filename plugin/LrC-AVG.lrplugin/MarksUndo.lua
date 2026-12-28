-- undo_marks { photo_uuid, catalog, marks = { { field, left, left_text, to, to_text }, ... } } (GitHub issue #418): takes back
-- one photo's ratings, flags and labels for lr_undo_marks (engine\src\mcp\tools-undo-marks.ts). `left` is what a batch
-- left, `to` what the photo held before it, both from the write journal; the texts are the label's.
--
-- Each mark is read again inside the write gate, right before the write, as Marks.lua does, and only one that still holds
-- `left` goes back. Answers { uuid, filename, marks = { { field, status, before, after, before_text, after_text }, ... } }:
--   restored        it held `left` and was written back;
--   already         it holds `to`;
--   changed_since   it holds something else, which is kept.
-- status = "already_marked" when every mark was changed since, so that the write status lists the photo as passed over.
--
-- A label with a text goes back by it: setRawMetadata takes "label: (string) The name of assigned color label" [handle:
-- https://lrc.mcor.dev/modules/LrPhoto.html, setRawMetadata, read 2026-12-28]. That a text outside the active set comes
-- back so is [unverified] until the Lightroom check (docs\reports\phase11\UNDO-MARKS-418.md).
-- Another catalog than `catalog` is refused (wrong_catalog), for uuids and marks belong to the one they were read in.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Marks = require 'Marks'
local Photos = require 'Photos'

local MarksUndo = {}

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- Whether every mark names a field and has both values.
local function valid(marks)
    if type(marks) ~= "table" or #marks == 0 then return false end
    for _, m in ipairs(marks) do
        if type(m) ~= "table" or not Marks.MARKS[m.field] or m.left == nil or m.to == nil then return false end
        local byText = m.field == "label" and type(m.to_text) == "string" and m.to_text ~= ""
        if not byText and not Marks.MARKS[m.field].values[m.to] then return false end
    end
    return true
end

local function is(value, text, wanted, wantedText)
    return value == wanted and (text == nil or wantedText == nil or text == wantedText)
end

local function judge(photo, m)
    local value, text = Marks.MARKS[m.field].read(photo), Marks.textOf(m.field, photo)
    local status = "changed_since"
    if is(value, text, m.to, m.to_text) then status = "already" elseif is(value, text, m.left, m.left_text) then status = "restored" end
    return { field = m.field, status = status, before = value, before_text = text, after = value, after_text = text }
end

local function judgeAll(photo, marks)
    local out = {}
    for i, m in ipairs(marks) do out[i] = judge(photo, m) end
    return out
end

local function anyToWrite(rows)
    for _, r in ipairs(rows) do if r.status == "restored" then return true end end
    return false
end

local function put(photo, m)
    if m.field == "label" and type(m.to_text) == "string" and m.to_text ~= "" then
        photo:setRawMetadata("label", m.to_text)
    else
        photo:setRawMetadata(Marks.MARKS[m.field].key, m.to)
    end
end

function MarksUndo.run(payload)
    local marks = payload.marks
    if not valid(marks) then return fail("bad_request", "marks must list fields with left and to") end
    local catalog = LrApplication.activeCatalog()
    local open = catalog:getPath()
    if type(payload.catalog) ~= "string" or string.lower(open) ~= string.lower(payload.catalog) then
        return fail("wrong_catalog", "the catalog open in Lightroom is " .. tostring(open) .. ", not " .. tostring(payload.catalog) .. ", where these marks were made")
    end
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end

    local function read()
        local ok, rows
        catalog:withReadAccessDo(function() ok, rows = LrTasks.pcall(judgeAll, photo, marks) end)
        if ok then return rows end
        return nil, tostring(rows)
    end
    local function answer(rows)
        local kept = 0
        for _, r in ipairs(rows) do if r.status == "changed_since" then kept = kept + 1 end end
        return { uuid = d.uuid, filename = d.filename, marks = rows, status = kept == #rows and "already_marked" or nil }
    end

    local rows, err = read()
    if not rows then return fail("read_failed", "marks: " .. err, true) end
    if not anyToWrite(rows) then return answer(rows) end

    local judged, busy
    local ok, raised = LrTasks.pcall(function()
        local _
        _, busy = Gate.write(catalog, "AVG undo marks", function()
            judged = judgeAll(photo, marks)
            for i, r in ipairs(judged) do if r.status == "restored" then put(photo, marks[i]) end end
        end)
    end)
    if judged == nil then -- the gate never came, or the read in it raised: nothing was written
        if busy then return nil, busy end
        return fail("read_failed", "marks: " .. tostring(raised), true)
    end
    local now, afterErr = read()
    for i, r in ipairs(judged) do
        if r.status == "restored" then
            r.after, r.after_text = nil, nil
            if now then r.after, r.after_text = now[i].before, now[i].before_text end
        end
    end
    local out = answer(judged)
    out.write_error, out.after_error = not ok and tostring(raised) or nil, afterErr
    return out
end

return MarksUndo
