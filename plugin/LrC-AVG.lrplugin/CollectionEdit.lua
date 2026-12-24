-- Smart collections, reading one collection and deleting one (plugin 1.5.0, GitHub issue #218 row 7; upstream's
-- create_smart_collection and delete_collection [upstream claim: Automaat/lightroom-mcp@1040453
-- plugin/LightroomMCP.lrplugin/HandlerCollections.lua:204-210, 467-498], MIT, see THIRD_PARTY_NOTICES.md).
-- Each handler runs in its own task (Dispatch.lua) and returns a result table, or nil plus an error table.
--
-- create_smart_collection { name, set_path, criteria }: a smart collection whose rules are the search
--   descriptor's entries the engine built (engine\src\library\search.ts), intersected, inside the collection
--   sets `set_path` (each made when missing). A collection of that name already there is refused
--   (already_exists): nothing is replaced.
-- get_collection { collection_id } (issue #309): the collection as list_collections lists it, with a smart one's
--   rules as `search_description`. CollectionTree.lua uses this file's readers for its own commands.
-- delete_collection { collection_id }: deletes the collection; its photos stay in the catalog. `before` is
--   what the engine needs to make it again: name, set path, smart, photo count, and the member uuids of a
--   regular collection or the search description of a smart one.
--
-- SDK: createSmartCollection(name, searchDesc, parent, canReturnPrior) needs write access, and the new
-- collection "is not available for access until that function returns" [handle: D:\Developer\LightRoom
-- Classic Dev Kit\API Reference\modules\LrCatalog.html, createSmartCollection]; collection:delete() "Must be
-- called from within one of the catalog:with___WriteAccessDo gates" and getSearchDescription "must be called
-- from within an asynchronous task" and throws for a collection that is not smart [handle: modules\
-- LrCollection.html, delete, getSearchDescription]. batchGetRawMetadata(photos, keys) "Retrieves unformatted
-- metadata for multiple photos" [handle: LrCatalog.html, batchGetRawMetadata]; it runs outside any gate, as
-- upstream runs it [upstream claim: HandlerExport.lua:283-284 at 1040453].

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Transfer = require 'Transfer'

local CollectionEdit = {}

-- The most member uuids one deleting command's `before` lists [inference: the figure].
CollectionEdit.MAX_MEMBERS = 5000

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

function CollectionEdit.validCriteria(criteria)
    if type(criteria) ~= "table" or #criteria == 0 then return false end
    for _, c in ipairs(criteria) do
        if type(c) ~= "table" or type(c.criteria) ~= "string" or type(c.operation) ~= "string" then return false end
    end
    return true
end

-- The search description of rules the engine built: all must match.
function CollectionEdit.searchDesc(criteria)
    local desc = { combine = "intersect" }
    for i, c in ipairs(criteria) do desc[i] = c end
    return desc
end

function CollectionEdit.createSmart(payload)
    local name, setPath, criteria = payload.name, payload.set_path or {}, payload.criteria
    local bad = Transfer.badName(name, setPath)
    if bad then return nil, bad end
    if not CollectionEdit.validCriteria(criteria) then return fail("bad_request", "criteria must be a non-empty list of { criteria, operation, value }") end
    local catalog = LrApplication.activeCatalog()
    local existing = Transfer.existing(catalog, setPath, name)
    if existing then
        local d = Transfer.describeCollection(catalog, existing)
        return fail("already_exists", "a collection named " .. tostring(d.name) .. " is already there (id " .. tostring(d.local_id) .. "): give another name")
    end
    local made
    local status, err = Gate.write(catalog, "AVG create smart collection", function()
        local parent = nil
        for _, level in ipairs(setPath) do parent = catalog:createCollectionSet(level, parent, true) end
        made = catalog:createSmartCollection(name, CollectionEdit.searchDesc(criteria), parent, false)
    end)
    if not status then return nil, err end
    if not made then return fail("create_failed", "Lightroom made no smart collection named " .. name, true) end
    local d = Transfer.describeCollection(catalog, made)
    d.created = true
    return d
end

-- A search description as plain data for the answer (keys as strings; a value Json.lua cannot write as its text).
local function plain(v, depth)
    local t = type(v)
    if t == "string" or t == "number" or t == "boolean" then return v end
    if t ~= "table" or depth > 8 then return tostring(v) end
    local out = {}
    for k, x in pairs(v) do out[tostring(k)] = plain(x, depth + 1) end
    return out
end

-- A smart collection's rules as plain data; raises for a collection that is not smart.
function CollectionEdit.rules(collection)
    return plain(collection:getSearchDescription(), 0)
end

-- The uuids of `photos`, at most `room`; `truncated` when there were more.
local function uuidsOf(catalog, photos, room)
    local slice = {}
    for i = 1, math.min(#photos, room) do slice[i] = photos[i] end
    local raw = catalog:batchGetRawMetadata(slice, { "uuid" }) or {}
    local out = {}
    for _, photo in ipairs(slice) do
        local r = raw[photo]
        if r and type(r.uuid) == "string" then out[#out + 1] = r.uuid end
    end
    return out, #photos > #slice or #out < #slice
end

-- The collection with this id, or nil plus the error; a collection set or a published collection is refused.
function CollectionEdit.target(catalog, id)
    if type(id) ~= "number" or id ~= math.floor(id) or id < 0 then return fail("bad_request", "collection_id must be a whole number") end
    local collection = catalog:getCollectionByLocalIdentifier(id)
    if not collection then return fail("unknown_collection", "no collection has id " .. tostring(id)) end
    local kind
    catalog:withReadAccessDo(function() kind = collection:type() end)
    if kind ~= "LrCollection" and kind ~= "LrSmartCollection" then
        return fail("unknown_collection", "id " .. tostring(id) .. " is a " .. tostring(kind) .. ", not a collection")
    end
    return collection
end

-- Transfer.describeCollection, with a smart collection's rules as `search_description`; or nil plus the error.
function CollectionEdit.describe(catalog, collection)
    local d = Transfer.describeCollection(catalog, collection)
    if d.smart then -- isSmartCollection() (Transfer.describeCollection), not type()
        local ok, desc = LrTasks.pcall(CollectionEdit.rules, collection)
        if not ok or type(desc) ~= "table" then
            return fail("read_failed", "the rules of the smart collection " .. tostring(d.name) .. " could not be read: " .. tostring(desc), true)
        end
        d.search_description = desc
    end
    return d
end

-- What makes the collection again, with at most `room` member uuids; or nil plus the error. Whoever deletes calls
-- this first and refuses on an error, so that nothing is lost (PR #231 review).
function CollectionEdit.before(catalog, collection, room)
    local before, err = CollectionEdit.describe(catalog, collection)
    if not before then
        err.message = "not deleted: " .. err.message
        return nil, err
    end
    if before.smart then return before end
    local ok, uuids, truncated = LrTasks.pcall(uuidsOf, catalog, collection:getPhotos() or {}, room)
    if not ok then return fail("read_failed", "members of " .. tostring(before.name) .. ": " .. tostring(uuids), true) end
    if truncated then
        return fail("too_large", "not deleted: only " .. #uuids .. " of the photos of " .. tostring(before.name) .. " could be listed for putting it back (at most "
            .. CollectionEdit.MAX_MEMBERS .. " in one call); delete it in Lightroom if that is intended")
    end
    before.member_uuids, before.members_truncated = uuids, false
    return before
end

function CollectionEdit.get(payload)
    local catalog = LrApplication.activeCatalog()
    local collection, err = CollectionEdit.target(catalog, payload.collection_id)
    if not collection then return nil, err end
    return CollectionEdit.describe(catalog, collection)
end

function CollectionEdit.delete(payload)
    local catalog = LrApplication.activeCatalog()
    local collection, err = CollectionEdit.target(catalog, payload.collection_id)
    if not collection then return nil, err end
    local before, unread = CollectionEdit.before(catalog, collection, CollectionEdit.MAX_MEMBERS)
    if not before then return nil, unread end
    local status, busy = Gate.write(catalog, "AVG delete collection", function() collection:delete() end)
    if not status then return nil, busy end
    return { before = before, deleted = catalog:getCollectionByLocalIdentifier(payload.collection_id) == nil }
end

return CollectionEdit
