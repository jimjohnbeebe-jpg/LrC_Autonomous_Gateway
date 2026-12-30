-- get_publish_status { service_id, collection_id, offset, limit } (GitHub issue #309): what the Publish Services panel
-- holds, read only. Upstream's get_publish_status [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin\
-- LightroomMCP.lrplugin\HandlerPublish.lua], rewritten: photos carry their uuid and file name, not the catalog's local id.
--   no id: { count, services = { { service_id, name } } }
--   service_id: { count, collections = { { collection_id, path } } }, those inside sets too, path "Set / Name"
--   collection_id too: { count, photos = { { uuid, filename, status, publish_count } } }, status never_published, edited
--     (since it was last published), unchanged, removed (published, and since taken out of the collection), or unavailable
--     when a value could not be read
--     The photos come from getPhotos ("all of the photos in this collection"). getPublishedPhotos gives "the publication data
--     for photos in this collection" [handle: https://lrc.mcor.dev/modules/LrPublishedCollection.html], and for two photos
--     never published it gave none [handle: docs\reports\phase11\PUBLISH-377.md "Observed"]. Whether it still lists a photo
--     taken out of the collection is [unverified].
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

-- Every photo of the collection, then those published and since taken out: { photo, member, removed, unknown }. `member` is
-- its publication data, nil when it has none; `unknown` when some data could not be matched to its photo, so that a photo
-- without data may be the one; when there are fewer such photos than such data, the rest are entries of their own, without a
-- photo, so that the collection never reads as whole (Greptile, PR #470). nil when Lightroom could not give either list.
function Publish.entries(collection)
    local photos = read("table", function() return collection:getPhotos() end)
    local members = photos and read("table", function() return collection:getPublishedPhotos() end)
    if not members then return nil end
    local memberOf, order, unmatched = {}, {}, 0
    for i, member in ipairs(members) do
        if i % 50 == 0 then LrTasks.yield() end -- PRD NFR-1
        local ok, photo = LrTasks.pcall(function() return member:getPhoto() end)
        local id = ok and photo ~= nil and idOf(photo)
        if id then
            memberOf[id] = member
            order[#order + 1] = { id = id, photo = photo }
        else
            unmatched = unmatched + 1
        end
    end
    local entries, inside, doubtful = {}, {}, 0
    for i, photo in ipairs(photos) do
        if i % 50 == 0 then LrTasks.yield() end
        local id = idOf(photo)
        local member = id and memberOf[id] or nil
        local unknown = member == nil and (unmatched > 0 or not id)
        if unknown then doubtful = doubtful + 1 end
        if id then inside[id] = true end
        entries[i] = { photo = photo, member = member, unknown = unknown }
    end
    for _, o in ipairs(order) do
        if not inside[o.id] then entries[#entries + 1] = { photo = o.photo, member = memberOf[o.id], removed = true } end
    end
    for _ = doubtful + 1, unmatched do entries[#entries + 1] = { unknown = true } end
    return entries
end

-- The status of one of them and its publish count, nil when not known.
local function entryStatus(entry)
    if entry.unknown then return "unavailable", nil end
    local member = entry.member
    if not member then return "never_published", 0 end
    local count = read("number", function() return member:getPublishCount() end)
    if count and not wholeNumber(count, 0) then count = nil end
    if entry.removed then return "removed", count end
    return statusOf(count, read("boolean", function() return member:getEditedFlag() end)), count
end

local function photoRows(catalog, entries)
    local rows, photos, rowOf = {}, {}, {}
    for i, entry in ipairs(entries) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local status, count = entryStatus(entry)
        rows[i] = { status = status, publish_count = count }
        if entry.photo then
            photos[#photos + 1] = entry.photo
            rowOf[#photos] = rows[i]
        end
    end
    local described = read("table", function() return Photos.describePage(catalog, photos) end) or {}
    for i, row in ipairs(rowOf) do
        local d = described[i] or {}
        row.uuid, row.filename = d.uuid, d.filename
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

-- For PublishNow.lua: a value read without passing a provider's error on, and whether one of the entries waits to be published.
Publish.read = read
function Publish.waits(entry)
    local status = entryStatus(entry)
    return status == "never_published" or status == "edited"
end

local function photosOf(catalog, serviceId, collectionId, offset, limit)
    local collection, err = Publish.find(catalog, serviceId, collectionId)
    if not collection then return nil, err end
    local entries = Publish.entries(collection)
    if not entries then
        return fail("read_failed", "Lightroom could not read the photos of published collection " .. collectionId .. " (a collection set has none of its own)", true)
    end
    return { count = #entries, photos = photoRows(catalog, pageOf(entries, offset, limit)) }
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
