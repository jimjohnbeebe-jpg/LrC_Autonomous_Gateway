-- The Library filter and the photos on show in the filmstrip (GitHub issues #375, #370).
--
-- ViewFilter.read(catalog): catalog:getCurrentViewFilter() as plain data, for get_active_sources; nil plus the error text.
-- ViewFilter.isOn(filter), settled(catalog), putBack(catalog, filter): for a command that changes what is open. Lightroom keeps a
--   filter for each source: after a switch it is off, and off too after the switch back, with its values kept [handle:
--   docs\reports\phase11\SHOW-358-374.md "Observed"]. What the lock of the filter bar changes in that is [unverified].
-- set_view_filter { filter, show_bar } -> { before, after, write_error, list, on_show }: filter is what catalog:setViewFilter takes; without it
--   the present one is set again (to show or hide the bar alone). `before` and `after` are read. The engine sends it only
--   for lr_set_library_filter: it changes what the user sees, no photo.
--   list: "changed", "unchanged" or "moving" (settle); on_show: how many photos are.
-- get_filmstrip { offset, limit } -> { selected_count, count, photos, unsettled }: every photo on show, described as get_selection does.
--   With several photos selected Lightroom answers those instead (catalog:getMultipleSelectedOrAllPhotos [handle: GitHub issue
--   #370, "SDK reference"]), so only selected_count is answered then, and the selection is left alone.
--
-- Seen by probe P13 in Lightroom 16.1 [handle: docs\reports\phase11\PARITY-PROBES.md of pull request 442, p13-filmstrip.json]:
-- the filter's fields; that fields a set leaves out stay as they were; that a filter set and put back reads the same;
-- that with one photo selected a filtered photo is not in the list. With none selected, and for a collapsed stack, [unverified].
-- setViewFilter's showFilterBar is new in 16.1 [handle: GitHub issue #375, "SDK reference"].

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local Catalog = require 'Catalog'
local DevelopSession = require 'DevelopSession'
local Needs = require 'Needs'
local Photos = require 'Photos'

local ViewFilter = {}

ViewFilter.MAX_PAGE = 500
local MAX_DEPTH = 5
-- How long the photos on show may take to change after a new filter, how long they must stay the same, and how long all of
-- that may take [inference: the figures].
local CHANGE_SECONDS, SAME_SECONDS, STEADY_SECONDS, SETTLE_SECONDS = 5, 1, 0.3, 12
-- How long the filter may take to read back as set, and how long one put back must stay, as Lightroom loads a source's own
-- one late [inference: the figures].
local READ_BACK_SECONDS, HOLD_SECONDS = 2, 2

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

function ViewFilter.isOn(filter)
    return type(filter) == "table" and (filter.filtersActive == true or filter.searchStringActive == true or filter.columnBrowserActive == true)
end

-- The filter once it stays the same for SAME_SECONDS, or the last one read; nil plus the error text.
function ViewFilter.settled(catalog)
    local last, why, since
    DevelopSession.waitFor(function()
        local now
        now, why = ViewFilter.read(catalog)
        if not (now and last and holds(now, last) and holds(last, now)) then last, since = now, LrDate.currentTime() end
        return LrDate.currentTime() - since >= SAME_SECONDS
    end, CHANGE_SECONDS)
    return last, why
end

-- Turns `filter` on again after the source it was on is open again, and sets it anew when Lightroom loads another one
-- meanwhile. Returns whether it stayed for HOLD_SECONDS, and Lightroom's error text.
function ViewFilter.putBack(catalog, filter)
    local since, setAt, why
    local held = DevelopSession.waitFor(function()
        local now, t = ViewFilter.read(catalog), LrDate.currentTime()
        if now and holds(now, filter) then
            since = since or t
            return t - since >= HOLD_SECONDS
        end
        since = nil
        if not setAt or t - setAt >= READ_BACK_SECONDS then
            local ok, err = LrTasks.pcall(function() return catalog:setViewFilter(filter) end)
            setAt, why = t, (not ok) and tostring(err) or nil
        end
        return false
    end, SETTLE_SECONDS)
    return held, why
end

-- Every photo on show and a mark of the list, to tell one list from another; or nil plus the error text.
local function listed(catalog)
    local ok, all = LrTasks.pcall(function() return catalog:getMultipleSelectedOrAllPhotos() end)
    if not ok or type(all) ~= "table" then return nil, tostring(all) end
    local sum = 0
    for i, photo in ipairs(all) do sum = (sum * 31 + (tonumber(photo.localIdentifier) or i)) % 2147483647 end
    return all, #all .. ":" .. sum
end

local function selectedCount(catalog)
    return catalog:getTargetPhoto() and #(catalog:getTargetPhotos() or {}) or 0
end

-- Lightroom stores a filter at once and changes the photos on show later [handle: docs\reports\phase11\FILTER-375-370.md
-- "Observed"]. Waits until the list differs from `was` and then stays the same for SAME_SECONDS: "changed", or "unchanged" when
-- it did not differ in CHANGE_SECONDS (the new filter may let the same photos through), or "moving" when it does not
-- come to rest; and how many photos are on show. nil with several selected, when Lightroom lists those.
local function settle(catalog, was)
    if not was or selectedCount(catalog) > 1 then return nil end
    local start = LrDate.currentTime()
    local all, mark = listed(catalog)
    local since, state = start, nil
    DevelopSession.waitFor(function()
        local photos, now = listed(catalog)
        local t = LrDate.currentTime()
        if photos and now ~= mark then all, mark, since = photos, now, t end
        if mark ~= was then
            if t - since >= SAME_SECONDS then state = "changed" end
        elseif t - start >= CHANGE_SECONDS then
            state = "unchanged"
        end
        return state ~= nil
    end, SETTLE_SECONDS)
    return state or "moving", all and #all or nil
end

local function set(catalog, payload)
    local before, why = ViewFilter.read(catalog)
    if not before then return fail("read_failed", "the Library filter could not be read, so it was not changed: " .. why, true) end
    local want = payload.filter
    local was
    if want and not holds(before, want) and selectedCount(catalog) <= 1 then
        local all, mark = listed(catalog)
        was = all and mark
    end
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
    local list, count
    if ok and after then list, count = settle(catalog, was) end
    return { before = before, after = after, after_error = after == nil and why or nil, write_error = (not ok) and tostring(err) or nil,
        list = list, on_show = count }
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

local function pageOf(all, offset, limit)
    local page = {}
    for i = offset + 1, math.min(offset + limit, #all) do page[#page + 1] = all[i] end
    return page
end

-- Whether the page's photos have the stars the filter asks for: a list read too early does not. Only the stars, whose
-- fields are known (P13); a filter that cannot be read does not count against the list.
local function agrees(catalog, all, offset, limit)
    local filter = ViewFilter.read(catalog)
    if not filter or filter.filtersActive ~= true or type(filter.minRating) ~= "number" then return true end
    local page, stars, op = pageOf(all, offset, limit), filter.minRating, filter.ratingOp
    if #page == 0 then return true end
    local ok, raw = LrTasks.pcall(function() return catalog:batchGetRawMetadata(page, { "rating" }) end)
    if not ok or type(raw) ~= "table" then return true end
    for _, photo in ipairs(page) do
        local has = raw[photo] and raw[photo].rating or 0
        if (op == ">=" and has < stars) or (op == "<=" and has > stars) or (op == "==" and has ~= stars) then return false end
    end
    return true
end

function ViewFilter.filmstrip(payload)
    local offset, limit = payload.offset or 0, payload.limit or 100
    if not wholeFrom(offset, 0, math.huge) or not wholeFrom(limit, 1, ViewFilter.MAX_PAGE) then
        return fail("bad_request", "offset must be 0 or more, and limit 1 to " .. ViewFilter.MAX_PAGE)
    end
    local catalog = LrApplication.activeCatalog()
    return Catalog.exclusive("get_filmstrip", function()
        if Catalog.heldView() then return fail("busy", "LrC-AVG has the view while it works on photos: ask again when that call has ended", true) end
        local selected = selectedCount(catalog)
        if selected > 1 then return { selected_count = selected } end
        local all, mark = listed(catalog)
        local since = LrDate.currentTime()
        local steady = DevelopSession.waitFor(function()
            local photos, now = listed(catalog)
            if now ~= mark then all, mark, since = photos, now, LrDate.currentTime() end
            return all ~= nil and LrDate.currentTime() - since >= STEADY_SECONDS and agrees(catalog, all, offset, limit)
        end, SETTLE_SECONDS)
        if not all then return fail("read_failed", "Lightroom did not list the photos on show: " .. tostring(mark), true) end
        local page = pageOf(all, offset, limit)
        return { selected_count = selected, count = #all, photos = Photos.describePage(catalog, page, { where = true }), unsettled = not steady or nil }
    end)
end

return ViewFilter
