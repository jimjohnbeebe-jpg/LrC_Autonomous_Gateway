-- The Library filter and the photos on show in the filmstrip (GitHub issues #375, #370).
--
-- ViewFilter.read(catalog): catalog:getCurrentViewFilter() as plain data, for get_active_sources; nil plus the error text.
-- set_view_filter { filter, show_bar } -> { before, after, write_error }: filter is what catalog:setViewFilter takes; without it
--   the present one is set again (to show or hide the bar alone). `before` and `after` are read. The engine sends it only
--   for lr_set_library_filter: it changes what the user sees, no photo.
-- get_filmstrip { offset, limit } -> { selected_count, count, photos }: every photo on show, described as get_selection does.
--   With several photos selected Lightroom answers those instead (catalog:getMultipleSelectedOrAllPhotos [handle: GitHub issue
--   #370, "SDK reference"]), so only selected_count is answered then, and the selection is left alone.
--
-- Seen by probe P13 in Lightroom 16.1 [handle: docs\reports\phase11\PARITY-PROBES.md of pull request 442, p13-filmstrip.json]:
-- the filter's fields; that fields a set leaves out stay as they were; that a filter set and put back reads the same;
-- that with one photo selected a filtered photo is not in the list. With none selected, and for a collapsed stack, [unverified].
-- setViewFilter's showFilterBar is new in 16.1 [handle: GitHub issue #375, "SDK reference"].

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Catalog = require 'Catalog'
local DevelopSession = require 'DevelopSession'
local Needs = require 'Needs'
local Photos = require 'Photos'

local ViewFilter = {}

ViewFilter.MAX_PAGE = 500
local MAX_DEPTH = 5
local READ_BACK_SECONDS = 2 -- how long the filter may take to read back as set [inference: the figure]

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- `value` without what JSON cannot carry. Lightroom answers a field with no value as the text "<nil>" (p13-filmstrip.json): it is
-- kept, since a filter set back with it read the same there.
local function plain(value, depth)
    local kind = type(value)
    if kind == "boolean" or kind == "number" or kind == "string" then return value end
    if kind ~= "table" or depth > MAX_DEPTH then return nil end
    local out = {}
    for k, v in pairs(value) do
        if type(k) == "number" or type(k) == "string" then out[k] = plain(v, depth + 1) end
    end
    return out
end

function ViewFilter.read(catalog)
    local ok, filter = LrTasks.pcall(function() return catalog:getCurrentViewFilter() end)
    if not ok then return nil, tostring(filter) end
    if type(filter) ~= "table" then return nil, "Lightroom gave no filter" end
    return plain(filter, 1)
end

-- Whether `now` holds every plain field of `want`.
local function holds(now, want)
    for k, v in pairs(want) do
        if type(v) ~= "table" and now[k] ~= v then return false end
    end
    return true
end

local function set(catalog, payload)
    local before, why = ViewFilter.read(catalog)
    if not before then return fail("read_failed", "the Library filter could not be read, so it was not changed: " .. why, true) end
    local want = payload.filter
    local ok, err = LrTasks.pcall(function()
        local filter = want or catalog:getCurrentViewFilter()
        if payload.show_bar == nil then return catalog:setViewFilter(filter) end
        return catalog:setViewFilter(filter, payload.show_bar)
    end)
    local after
    DevelopSession.waitFor(function()
        after, why = ViewFilter.read(catalog)
        return not ok or (after ~= nil and holds(after, want or {}))
    end, READ_BACK_SECONDS)
    return { before = before, after = after, after_error = after == nil and why or nil, write_error = (not ok) and tostring(err) or nil }
end

function ViewFilter.set(payload)
    if payload.filter == nil and payload.show_bar == nil then return fail("bad_request", "set_view_filter needs filter or show_bar") end
    if payload.filter ~= nil and type(payload.filter) ~= "table" then return fail("bad_request", "filter must be a table") end
    if payload.show_bar ~= nil then
        if type(payload.show_bar) ~= "boolean" then return fail("bad_request", "show_bar must be true or false") end
        local present, unavailable = Needs.release("Showing or hiding the filter bar", 16, 1)
        if not present then return nil, unavailable end
    end
    local catalog = LrApplication.activeCatalog()
    return Catalog.exclusive("set_view_filter", function() return set(catalog, payload) end)
end

local function wholeFrom(value, least, most)
    return type(value) == "number" and value == math.floor(value) and value >= least and value <= most
end

function ViewFilter.filmstrip(payload)
    local offset, limit = payload.offset or 0, payload.limit or 100
    if not wholeFrom(offset, 0, math.huge) or not wholeFrom(limit, 1, ViewFilter.MAX_PAGE) then
        return fail("bad_request", "offset must be 0 or more, and limit 1 to " .. ViewFilter.MAX_PAGE)
    end
    local catalog = LrApplication.activeCatalog()
    return Catalog.exclusive("get_filmstrip", function()
        if Catalog.heldView() then return fail("busy", "LrC-AVG has the view while it works on photos: ask again when that call has ended", true) end
        local selected = catalog:getTargetPhoto() and #(catalog:getTargetPhotos() or {}) or 0
        if selected > 1 then return { selected_count = selected } end
        local ok, all = LrTasks.pcall(function() return catalog:getMultipleSelectedOrAllPhotos() end)
        if not ok or type(all) ~= "table" then return fail("read_failed", "Lightroom did not list the photos on show: " .. tostring(all), true) end
        local page = {}
        for i = offset + 1, math.min(offset + limit, #all) do page[#page + 1] = all[i] end
        return { selected_count = selected, count = #all, photos = Photos.describePage(catalog, page, { where = true }) }
    end)
end

return ViewFilter
