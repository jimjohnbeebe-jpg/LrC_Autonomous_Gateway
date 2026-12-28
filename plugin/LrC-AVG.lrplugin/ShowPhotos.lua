-- show_photos (GitHub issue #358): what the user asked to see, on their screen. It moves Lightroom and leaves it there;
-- nothing in the catalog changes. The engine sends it only for lr_show_photos, never as a side effect of another tool.
--
-- show_photos { uuids or select_none, source, view, zoom, reveal }, at least one of them:
--   source { kind = "all_photographs" | "quick_collection" | "previous_import" | "collection" (id) | "folder" (path) };
--   uuids: selected, the first that can be shown active; view: a key of VIEWS; zoom "fit", "fill" or "100";
--   reveal: names of one Develop slider to try in turn, whose panel is opened (engine\src\params\develop-range.ts).
-- Answers { before, after, shown, hidden, filter, filter_error, searched_all, selected, switched, view_error, zoom_error, reveal_error, revealed }: before and after
--   { module, sources, active, uuids, selected_count, filter }, at most MAX_PHOTOS uuids; hidden { uuid, filename, why = "collapsed_stack" |
--   "not_showing" }; with hidden ones, `filter` is the Library filter where they were last looked for (ViewFilter.read), read
--   there because Lightroom may keep another one for another source [unverified], and `searched_all` says that All Photographs
--   was looked in. With none of the photos on show, nothing is shown and the user's view is put back (`put_back`).
--
-- A switch of source turns the user's Library filter off (ViewFilter.lua). Whenever this command goes back to what the user had
-- open, it turns the filter on again (`filter_back`, with `filter_back_error`); when it stays elsewhere, `before.filter` and
-- `after.filter` tell the engine, whose `undo` names it.
--
-- A selection works only within the source Lightroom shows [handle: docs\reports\phase11\DEVELOP-309.md, "The check could not
-- select its photos"], so the source comes first, and what is on show is read before anything is selected: with several
-- selected, getMultipleSelectedOrAllPhotos answers those, else every photo on show, without the ones a filter hides (probe P13,
-- Lightroom 16.1, relayed by the parity lead thread; with none selected, as here, it is [unverified]). Photos not on show in
-- the open source are looked for once more in All Photographs, unless the call named the source.
-- Library views are entered from the grid: right after `compare`, no photo asked for was found on show for `survey` [handle:
-- docs\reports\phase11\SHOW-358-374.md "Observed"]; that Compare does not give up its photos is the [inference]. So the
-- photos are selected in the grid, which is also tried when none is found in the view the user has (`to_grid`).
-- The view names showView takes, and that revealPanel takes a slider's name, are [unverified] until `npm run show:check`.

local LrApplication = import 'LrApplication'
local LrApplicationView = import 'LrApplicationView'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrSelection = import 'LrSelection'
local LrTasks = import 'LrTasks'

local Catalog = require 'Catalog'
local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local Needs = require 'Needs'
local Photos = require 'Photos'
local Sources = require 'Sources'
local ViewFilter = require 'ViewFilter'

local ShowPhotos = {}

ShowPhotos.MAX_PHOTOS = 500
-- showView's names; `develop`: in the Develop module.
ShowPhotos.VIEWS = {
    grid = { name = "grid" }, loupe = { name = "loupe" }, compare = { name = "compare" }, survey = { name = "survey" },
    develop = { name = "develop_loupe", develop = true }, before_after = { name = "develop_before_after_horiz", develop = true },
}
local CONSTANTS = { all_photographs = "kAllPhotos", quick_collection = "kQuickCollectionIdentifier", previous_import = "kPreviousImport" }
local ZOOMS = { fit = "zoomToFit", fill = "zoomToFill", ["100"] = "zoomToOneToOne" }
-- How long the photos may take to come on show after a switch, and how long a part of them must stay the same to be all
-- there is; Lightroom's own stalls come on top (DevelopSession.waitFor) [inference: the figures].
local SHOW_SECONDS, SAME_SECONDS = 10, 2

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- The object setActiveSources takes, or nil plus the error.
local function sourceOf(catalog, source)
    if CONSTANTS[source.kind] then return catalog[CONSTANTS[source.kind]] end
    if source.kind == "folder" and type(source.path) == "string" then
        local ok, folder = LrTasks.pcall(function() return catalog:getFolderByPath(source.path) end)
        if ok and folder then return folder end
        return fail("unknown_folder", "no folder in the catalog has the path " .. source.path .. " (lr_list_folders lists them)")
    end
    if source.kind == "collection" and type(source.id) == "number" then
        local collection = catalog:getCollectionByLocalIdentifier(source.id)
        if not collection then
            local ok, published = LrTasks.pcall(function() return catalog:getPublishedCollectionByLocalIdentifier(source.id) end)
            collection = ok and published or nil
        end
        if collection then return collection end
        return fail("unknown_collection", "no collection has id " .. source.id)
    end
    return fail("bad_request", "source must be all_photographs, quick_collection, previous_import, a collection's id or a folder's path")
end

-- The photos named, each once, or nil plus the error: a uuid no photo has refuses the call before anything moves.
local function resolve(catalog, uuids)
    if uuids == nil then return {} end
    if type(uuids) ~= "table" or #uuids == 0 or #uuids > ShowPhotos.MAX_PHOTOS then return fail("bad_request", "uuids must list 1 to " .. ShowPhotos.MAX_PHOTOS .. " photos") end
    local list, seen = {}, {}
    for i, uuid in ipairs(uuids) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local photo, d = Photos.find(catalog, uuid)
        if not photo then return nil, d end
        if not seen[photo.localIdentifier] then
            seen[photo.localIdentifier] = true
            list[#list + 1] = { photo = photo, uuid = d.uuid, filename = d.filename }
        end
    end
    return list
end

-- What is open, from DevelopSession.captureView's record, and the Library filter over it.
local function stateOf(catalog, view, filter)
    local page = {}
    for i = 1, math.min(#(view.selection or {}), ShowPhotos.MAX_PHOTOS) do page[i] = view.selection[i] end
    local raw = #page > 0 and catalog:batchGetRawMetadata(page, { "uuid" }) or {}
    local uuids, active = {}, nil
    for _, photo in ipairs(page) do
        local uuid = raw[photo] and raw[photo].uuid
        if uuid then uuids[#uuids + 1] = uuid end
        if photo.localIdentifier == view.active.localIdentifier then active = uuid end
    end
    return { module = view.module, sources = Sources.describe(catalog, view.sources or {}), active = active, uuids = uuids, selected_count = #(view.selection or {}), filter = filter }
end

-- The filter the user had, on again after their source was opened again. Returns whether there was one to turn on.
local function filterBack(catalog, r)
    if not ViewFilter.isOn(r.before.filter) then return false end
    r.filter_back, r.filter_back_error = ViewFilter.putBack(catalog, r.before.filter)
    return true
end

-- The user's view as `was` holds it, and their filter when the source was switched. Returns whether the selection held; it is made
-- once more after the filter, which may change it [unverified].
local function goBack(catalog, was, switched, r, owns)
    local held = DevelopSession.restoreView(catalog, was, switched, owns)
    if switched and filterBack(catalog, r) then held = DevelopSession.restoreView(catalog, was, false, owns) end
    return held
end

-- `list` split into the photos on show and the others. Waits until all are, or the same part stayed for SAME_SECONDS.
local function onShow(catalog, list)
    local count, since, on, off = nil, nil, {}, list
    DevelopSession.waitFor(function()
        LrTasks.pcall(LrSelection.selectNone)
        local ok, photos = LrTasks.pcall(function() return catalog:getMultipleSelectedOrAllPhotos() end)
        local ids = {}
        for _, p in ipairs(ok and photos or {}) do ids[p.localIdentifier] = true end
        on, off = {}, {}
        for _, e in ipairs(list) do
            local to = ids[e.photo.localIdentifier] and on or off
            to[#to + 1] = e
        end
        if #off == 0 then return true end
        if #on ~= count then count, since = #on, LrDate.currentTime() end
        return #on > 0 and LrDate.currentTime() - since >= SAME_SECONDS
    end, SHOW_SECONDS)
    return on, off
end

local function hiddenOf(catalog, off)
    if #off == 0 then return {} end
    local photos, out = {}, {}
    for i, e in ipairs(off) do photos[i] = e.photo end
    local ok, raw = LrTasks.pcall(function() return catalog:batchGetRawMetadata(photos, { "isInStackInFolder", "stackInFolderIsCollapsed", "stackPositionInFolder" }) end)
    for i, e in ipairs(off) do
        local r = ok and raw and raw[e.photo] or {}
        local under = r.isInStackInFolder == true and r.stackInFolderIsCollapsed == true and (r.stackPositionInFolder or 1) > 1
        out[i] = { uuid = e.uuid, filename = e.filename, why = under and "collapsed_stack" or "not_showing" }
    end
    return out
end

-- The Library's grid, where every photo of the source can be selected. Not from Develop.
local function toGrid(r)
    if LrApplicationView.getCurrentModuleName() ~= "library" then return false end
    r.to_grid = LrTasks.pcall(LrApplicationView.showView, "grid")
    return r.to_grid
end

-- Selects what of `list` is on show; `named`: the source the call named, or nil. Fills r.shown, r.hidden and r.selected, and says whether a source was switched to.
local function select(catalog, list, r, named, owns)
    local on, off = onShow(catalog, list)
    if #on == 0 and not r.to_grid and toGrid(r) then on, off = onShow(catalog, list) end
    local switched = false
    local _, sources = LrTasks.pcall(function() return catalog:getActiveSources() end)
    local inAll = type(sources) == "table" and #sources == 1 and sources[1] == catalog.kAllPhotos
    if #off > 0 and not named and not inAll then
        switched = LrTasks.pcall(function() catalog:setActiveSources({ catalog.kAllPhotos }) end)
        if switched then
            local more, less = onShow(catalog, list)
            r.searched_all = true
            if #less > 0 then r.filter, r.filter_error = ViewFilter.read(catalog) end
            if #more > #on then
                on, off = more, less
            elseif type(sources) == "table" and #sources > 0 then -- nothing gained: back to what the user had open
                switched = not LrTasks.pcall(function() catalog:setActiveSources(sources) end)
                if not switched then filterBack(catalog, r) end
                if #on > 0 then on, off = onShow(catalog, list) end
            end
        end
    end
    if #off > 0 and not r.searched_all then
        r.filter, r.filter_error = ViewFilter.read(catalog)
        r.searched_all = inAll or nil
    end
    r.hidden, r.shown = hiddenOf(catalog, off), {}
    if #on == 0 then return switched end
    local photos = {}
    for i, e in ipairs(on) do photos[i], r.shown[i] = e.photo, e.uuid end
    r.selected = DevelopSession.restoreView(catalog, { active = photos[1], selection = photos }, false, owns)
    return switched
end

-- The error text of a view call, or nil.
local function tryView(name, ...)
    local ok, err = LrTasks.pcall(LrApplicationView[name], ...)
    return not ok and tostring(err) or nil
end

local function reveal(names, r)
    for _, name in ipairs(names) do
        local ok, err = LrTasks.pcall(LrDevelopController.revealPanel, name)
        if ok then
            r.revealed, r.reveal_error = name, nil
            return
        end
        r.reveal_error = tostring(err)
    end
end

-- The module the view is in, before anything is selected; an error table when Lightroom stays out of Develop.
local function toModule(view, wantsDevelop)
    if wantsDevelop then return Develop.toDevelop() end
    if view and LrApplicationView.getCurrentModuleName() ~= "library" then
        LrTasks.pcall(LrApplicationView.switchToModule, "library")
        DevelopSession.waitFor(function() return LrApplicationView.getCurrentModuleName() == "library" end, Develop.MODULE_WAIT_SECONDS)
    end
    return nil
end

local function show(catalog, want, owns)
    local was = DevelopSession.captureView(catalog)
    local r = { before = stateOf(catalog, was, (ViewFilter.read(catalog))) }
    local switched = false
    if want.source then
        local ok, err = LrTasks.pcall(function() catalog:setActiveSources({ want.source }) end)
        if not ok then return fail("source_failed", "Lightroom did not open it: " .. tostring(err), true) end
        switched = true
    end
    local notDevelop = toModule(want.view, (want.view and want.view.develop) or want.reveal ~= nil)
    if notDevelop then
        goBack(catalog, was, switched, r, owns)
        return nil, notDevelop
    end
    if (#want.photos > 0 or want.none) and want.view and not want.view.develop then toGrid(r) end
    if #want.photos > 0 then
        switched = select(catalog, want.photos, r, want.source, owns) or switched
        if #r.shown == 0 then
            r.put_back = goBack(catalog, was, switched, r, owns)
            r.after = stateOf(catalog, DevelopSession.captureView(catalog), (ViewFilter.read(catalog)))
            return r
        end
    end
    if want.none then
        LrTasks.pcall(LrSelection.selectNone)
        r.selected = DevelopSession.waitFor(function() return catalog:getTargetPhoto() == nil end, SAME_SECONDS)
    end
    if want.view then r.view_error = tryView("showView", want.view.name) end
    if want.zoom then r.zoom_error = tryView(want.zoom) end
    if want.reveal then reveal(want.reveal, r) end
    r.switched = switched
    local filter = switched and ViewFilter.settled(catalog) or ViewFilter.read(catalog)
    r.after = stateOf(catalog, DevelopSession.captureView(catalog), filter)
    return r
end

function ShowPhotos.show(payload)
    local want = { view = payload.view and ShowPhotos.VIEWS[payload.view], zoom = payload.zoom and ZOOMS[payload.zoom], reveal = payload.reveal, none = payload.select_none == true }
    if payload.view and not want.view then return fail("bad_request", "view must be grid, loupe, compare, survey, develop or before_after") end
    if payload.zoom and not want.zoom then return fail("bad_request", "zoom must be fit, fill or 100") end
    if want.reveal ~= nil and (type(want.reveal) ~= "table" or #want.reveal == 0) then return fail("bad_request", "reveal must list a slider's names") end
    if want.none and payload.uuids then return fail("bad_request", "give uuids or select_none, not both") end
    if not (want.none or payload.uuids or payload.source or want.view or want.zoom or want.reveal) then return fail("bad_request", "nothing to show: give uuids, source, view, zoom or reveal") end
    if payload.zoom == "fit" or payload.zoom == "fill" then
        local present, unavailable = Needs.check("Zooming to fit or fill", "16.0", "LrApplicationView.", LrApplicationView, { "zoomToFit", "zoomToFill" })
        if not present then return nil, unavailable end
    end
    local catalog = LrApplication.activeCatalog()
    local err
    if payload.source then
        want.source, err = sourceOf(catalog, payload.source)
        if not want.source then return nil, err end
    end
    want.photos, err = resolve(catalog, payload.uuids)
    if not want.photos then return nil, err end
    return Catalog.exclusive("show_photos", function(owns) return show(catalog, want, owns) end)
end

return ShowPhotos
