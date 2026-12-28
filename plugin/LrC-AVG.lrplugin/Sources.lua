-- get_active_sources {} (GitHub issues #326, #324): what the user has open in the Catalog, Folders, Collections or
-- Publish Services panel, and how many photos are selected; works with none selected.
--   { selected_count, sources = { { kind, id, name, set_path, smart, path, error } }, filter, filter_error }
-- filter: the Library filter over it (ViewFilter.lua, issue #375); not read while a batch holds the view.
-- kind: collection, smart_collection, collection_set, published_collection, published_collection_set, folder,
--   all_photographs, quick_collection, previous_import, temporary_images, last_catalog_export, other (`name` is then
--   what Lightroom calls it) or unreadable (`error` says why): a source is never left out.
-- catalog:getActiveSources() gives "Array of the currently viewed objects as LrCollection, LrCollectionSet,
-- LrPublishedCollection, LrPublishedCollectionSet, LrFolder or one of the string constants" [handle: D:\Developer\LightRoom
-- Classic Dev Kit\API Reference\modules\LrCatalog.html getActiveSources]. Observed in Lightroom 16.1 for a
-- collection, a smart one, a set, a folder, several at once and three of the constants [handle: docs\reports\phase11\
-- SOURCE-326.md], and a published collection. With a saved web, slideshow, print or book collection open the array is
-- empty (same report): the engine says so.
-- Read each time, never kept. While a batch of the engine has Lightroom elsewhere, the user's sources are those the
-- batch keeps (Catalog.heldView); else under the selection lock, so never those of another command half way.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Catalog = require 'Catalog'
local Transfer = require 'Transfer'
local ViewFilter = require 'ViewFilter'

local Sources = {}

local CONSTANTS = {
    kAllPhotos = "all_photographs", kQuickCollectionIdentifier = "quick_collection", kPreviousImport = "previous_import",
    kTemporaryImages = "temporary_images", kLastCatalogExport = "last_catalog_export",
}

local function constantKind(catalog, source)
    for key, kind in pairs(CONSTANTS) do
        local ok, value = LrTasks.pcall(function() return catalog[key] end)
        if ok and value == source then return kind end
    end
    return nil
end

-- Inside the caller's read gate.
local function describeObject(source)
    local class = tostring(source:type())
    if class == "LrFolder" then return { kind = "folder", name = source:getName(), path = source:getPath() } end
    if not class:find("Collection", 1, true) then return { kind = "other", name = class } end
    local published = class:find("Published", 1, true) and "published_" or ""
    local d = { id = source.localIdentifier, name = source:getName(), set_path = Transfer.setPathOf(source) }
    if class:find("Set", 1, true) then
        d.kind = published .. "collection_set"
    else
        -- isSmartCollection(), not type(): Transfer.lua describeCollection says why.
        d.smart = source:isSmartCollection() == true
        d.kind = published ~= "" and "published_collection" or d.smart and "smart_collection" or "collection"
    end
    return d
end

local function describe(catalog, sources)
    local list = {}
    for i, source in ipairs(sources) do
        local kind = constantKind(catalog, source)
        if kind then
            list[i] = { kind = kind }
        elseif type(source) == "string" then
            list[i] = { kind = "other", name = source }
        else
            -- One by one: before 16.1 this call could give folders that are not valid [handle:
            -- https://helpx.adobe.com/lightroom/kb/fixed-issues.html, cited in issue #326].
            local ok, d
            local gateOk, gateErr = LrTasks.pcall(function()
                catalog:withReadAccessDo(function() ok, d = LrTasks.pcall(describeObject, source) end)
            end)
            list[i] = ok and d or { kind = "unreadable", error = tostring(gateOk and d or gateErr) }
        end
    end
    return list
end

Sources.describe = describe -- ShowPhotos.lua says with it what was open

local function answer(catalog, sources, active, selection)
    -- With no photo selected getTargetPhotos is not "none" [handle: LrCatalog.html getTargetPhotos], so the active one decides.
    return { selected_count = active and #(selection or { active }) or 0, sources = describe(catalog, sources) }
end

function Sources.active()
    local catalog = LrApplication.activeCatalog()
    local function kept()
        local held = Catalog.heldView()
        return held and held.sources and answer(catalog, held.sources, held.active, held.selection) or nil
    end
    local r = kept()
    if r then return r end
    return Catalog.exclusive("get_active_sources", function()
        r = kept() -- a batch may have begun while this waited for the lock
        if r then return r end
        local ok, sources = LrTasks.pcall(function() return catalog:getActiveSources() end)
        if not ok or type(sources) ~= "table" then
            return nil, { code = "read_failed", recoverable = true, message = "Lightroom did not say what is open: " .. tostring(sources) }
        end
        local active = catalog:getTargetPhoto()
        local a = answer(catalog, sources, active, active and catalog:getTargetPhotos())
        a.filter, a.filter_error = ViewFilter.read(catalog)
        return a
    end)
end

return Sources
