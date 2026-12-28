-- get_publish_status { service_id, collection_id, offset, limit } (GitHub issue #309): what the Publish Services panel
-- holds, read only. Upstream's get_publish_status [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin\
-- LightroomMCP.lrplugin\HandlerPublish.lua], rewritten: photos carry their uuid and file name, not the catalog's local id.
--   no id: { count, services = { { service_id, name } } }
--   service_id: { count, collections = { { collection_id, path } } }, those inside sets too, path "Set / Name"
--   collection_id too: { count, photos = { { uuid, filename, status, publish_count } } }, status never_published, edited
--     (since it was last published), unchanged, or unavailable when a value could not be read
-- A row Lightroom could not read, or a set whose members it could not, has unavailable = true.
--
-- An error raised by these calls is never passed on or logged: it can hold a provider's details [upstream claim:
-- HandlerPublish.lua:6]. So every call goes through read(), and the messages below are our own.
--
-- SDK: catalog:getPublishServices(nil) gives "all services"; getPublishedCollectionByLocalIdentifier gives "The publish
-- collection or collection set object"; a service's and a set's getChildCollections and getChildCollectionSets,
-- getPublishedPhotos and getService "must be called from within an asynchronous task"; getPublishCount is "the number of
-- times the associated photo has been published", getEditedFlag "True if edited since last published" [handle:
-- D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\LrCatalog.html, LrPublishService.html,
-- LrPublishedCollection.html, LrPublishedCollectionSet.html, LrPublishedPhoto.html]. They run outside any gate, as
-- upstream runs them; which of them yield, and what Lightroom answers, is [unverified].

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Photos = require 'Photos'

local Publish = {}

Publish.MAX_PAGE = 200

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function wholeNumber(v, min, max)
    return type(v) == "number" and v == math.floor(v) and v >= min and (max == nil or v <= max)
end

-- fn's value when it is of the type expected, or nil.
local function read(expected, fn)
    local ok, value = LrTasks.pcall(fn)
    if ok and type(value) == expected then return value end
    return nil
end

local function idOf(object)
    local id = read("number", function() return object.localIdentifier end)
    if id and wholeNumber(id, 1) then return id end
    return nil
end

local function nameOf(object)
    return read("string", function() return object:getName() end)
end

local function pageOf(list, offset, limit)
    local page = {}
    for i = offset + 1, math.min(offset + limit, #list) do page[#page + 1] = list[i] end
    return page
end

-- nil for false, so that the field is left out.
local function orNil(flag) return flag and true or nil end

local function serviceRow(service)
    local id, name = idOf(service), nameOf(service)
    return { service_id = id, name = name, unavailable = orNil(not id or not name) }
end

-- The service's collections as rows, those inside its sets too, or nil when none of its children could be read.
local function collectionRows(service)
    local rows = {}
    local function visit(parent, prefix)
        local collections = read("table", function() return parent:getChildCollections() end)
        local sets = read("table", function() return parent:getChildCollectionSets() end)
        if not collections and not sets and parent == service then return nil end
        if not collections or not sets then
            rows[#rows + 1] = { path = prefix ~= "" and prefix:sub(1, -4) or nil, unavailable = true }
        end
        for _, collection in ipairs(collections or {}) do
            local id, name = idOf(collection), nameOf(collection)
            rows[#rows + 1] = { collection_id = id, path = name and prefix .. name or nil, unavailable = orNil(not id or not name) }
            if #rows % 50 == 0 then LrTasks.yield() end -- PRD NFR-1
        end
        for _, set in ipairs(sets or {}) do
            LrTasks.yield()
            visit(set, prefix .. (nameOf(set) or "?") .. " / ")
        end
        return rows
    end
    return visit(service, "")
end

local function statusOf(count, edited)
    if not count then return "unavailable" end
    if count == 0 then return "never_published" end
    if edited == nil then return "unavailable" end
    return edited and "edited" or "unchanged"
end

local function photoRows(catalog, members)
    local rows, photos, at = {}, {}, {}
    for i, member in ipairs(members) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local count = read("number", function() return member:getPublishCount() end)
        if count and not wholeNumber(count, 0) then count = nil end
        rows[i] = { status = statusOf(count, read("boolean", function() return member:getEditedFlag() end)), publish_count = count }
        local ok, photo = LrTasks.pcall(function() return member:getPhoto() end)
        if ok and photo ~= nil then
            photos[#photos + 1] = photo
            at[#photos] = i
        end
    end
    local described = read("table", function() return Photos.describePage(catalog, photos) end) or {}
    for n, i in ipairs(at) do
        local d = described[n] or {}
        rows[i].uuid, rows[i].filename = d.uuid, d.filename
    end
    -- A status with no photo to hold it to says nothing.
    for _, row in ipairs(rows) do
        if not row.uuid then row.status = "unavailable" end
    end
    return rows
end

-- The published collection and its service, or nil and why not. Both ids must be whole numbers.
function Publish.find(catalog, serviceId, collectionId)
    if not wholeNumber(serviceId, 1) or not wholeNumber(collectionId, 1) then return fail("bad_request", "service_id and collection_id must be whole numbers") end
    local ok, collection = LrTasks.pcall(function() return catalog:getPublishedCollectionByLocalIdentifier(collectionId) end)
    if not ok then return fail("read_failed", "Lightroom could not look up published collection " .. collectionId, true) end
    local okService, service = LrTasks.pcall(function() return collection:getService() end)
    if collection == nil or (okService and idOf(service) ~= serviceId) then
        return fail("unknown_collection", "publish service " .. serviceId .. " has no published collection with id " .. collectionId)
    end
    if not okService then return fail("read_failed", "Lightroom could not read which service published collection " .. collectionId .. " is in", true) end
    return collection, service
end

-- For PublishNow.lua: a value read without passing a provider's error on, and whether a photo waits to be published.
Publish.read = read
function Publish.waits(member)
    local status = statusOf(read("number", function() return member:getPublishCount() end), read("boolean", function() return member:getEditedFlag() end))
    return status == "never_published" or status == "edited"
end

local function photosOf(catalog, serviceId, collectionId, offset, limit)
    local collection, err = Publish.find(catalog, serviceId, collectionId)
    if not collection then return nil, err end
    local members = read("table", function() return collection:getPublishedPhotos() end)
    if not members then
        return fail("read_failed", "Lightroom could not read the photos of published collection " .. collectionId .. " (a collection set has none of its own)", true)
    end
    return { count = #members, photos = photoRows(catalog, pageOf(members, offset, limit)) }
end

function Publish.status(payload)
    local serviceId, collectionId = payload.service_id, payload.collection_id
    local offset, limit = payload.offset or 0, payload.limit or 100
    if not wholeNumber(offset, 0) or not wholeNumber(limit, 1, Publish.MAX_PAGE) then
        return fail("bad_request", "offset must be a whole number from 0, limit from 1 to " .. Publish.MAX_PAGE)
    end
    for _, id in pairs({ serviceId, collectionId }) do
        if not wholeNumber(id, 1) then return fail("bad_request", "service_id and collection_id must be whole numbers") end
    end
    if collectionId ~= nil and serviceId == nil then return fail("bad_request", "collection_id needs service_id") end
    local catalog = LrApplication.activeCatalog()
    if collectionId ~= nil then return photosOf(catalog, serviceId, collectionId, offset, limit) end
    local services = read("table", function() return catalog:getPublishServices() end)
    if not services then return fail("read_failed", "Lightroom could not read its publish services", true) end
    if serviceId == nil then
        local rows = {}
        for i, service in ipairs(pageOf(services, offset, limit)) do rows[i] = serviceRow(service) end
        return { count = #services, services = rows }
    end
    for _, service in ipairs(services) do
        if idOf(service) == serviceId then
            local rows = collectionRows(service)
            if not rows then return fail("read_failed", "Lightroom could not read the collections of publish service " .. serviceId, true) end
            return { count = #rows, collections = pageOf(rows, offset, limit) }
        end
    end
    return fail("unknown_service", "no publish service has id " .. serviceId)
end

return Publish
