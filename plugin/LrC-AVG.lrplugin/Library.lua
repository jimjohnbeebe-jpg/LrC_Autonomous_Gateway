-- Catalog commands kept from Automaat (PHASE6_PROTOTYPE_PLAN row 2, decision 3 [stated: Jim,
-- 2026-10-01, "Go with A"]; plugin 0.8.0): search_photos, list_collections, set_rating and
-- set_keywords; plugin 0.10.0 (GitHub issue #60 [stated: Jim, 2026-10-03, "Keyword hierarchy,
-- set_gps"]) adds keyword paths (KeywordTree.lua), list_keywords and set_gps. lr_get_selected_photos
-- uses Catalog.lua's get_selection. Each handler runs in its own task (Dispatch.lua) and returns a
-- result table, or nil plus an error table { code, message, recoverable } (PRD NFR-7).
--
-- search_photos { criteria, collection_id, offset, limit }: the engine builds the search descriptor's
--   entries (engine\src\library\search.ts); this side runs them, intersected, through findPhotos.
--   With no criteria and no collection, every photo (getAllPhotos), as Automaat does [upstream claim:
--   vendor\automaat\plugin\LightroomMCP.lrplugin\HandlerSearch.lua:110-114]. `count` is how many
--   matched; `photos` describes those from offset + 1, at most `limit`. Plugin 0.22.0: `folder` (a
--   full path) and `include_subfolders` keep only that folder's photos (folderPhotos). Plugin 1.5.0 (issue
--   #218): the engine's criteria also name camera, lens, ISO, flag, label, edits and file type; this side
--   passes every entry to findPhotos as it came. An entry may also be { combine = "union", entries = { ... } }, any of
--   its entries (issue #309, lr_search_photos' file_names): the SDK's descriptor "can contain nested combine entries"
--   [handle: API Reference\modules\LrCatalog.html findPhotos]; Lightroom took 100 of them [handle:
--   docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1].
-- list_collections {}: every collection, top level and inside collection sets, with the set path.
-- list_keywords { query, offset, limit }: the keyword tree's paths, paged as search_photos.
-- set_rating { photo_uuid, rating }, set_keywords { photo_uuid, add, remove } and set_gps
--   { photo_uuid, latitude, longitude } or { photo_uuid, clear }: one photo per command, written in a
--   named write gate and read back; the engine loops over the photos (engine\src\library\write.ts).
--   A photo that already holds what was asked is not written.
--
-- Catalog rules (.claude\rules\03-lightroom.md): findPhotos, getAllPhotos and
-- getCollectionByLocalIdentifier "must be called from within" a task [handle: https://lrc.mcor.dev/modules/LrCatalog.html
-- findPhotos, getAllPhotos, getCollectionByLocalIdentifier] and run outside any read gate, as
-- Automaat runs findPhotos [upstream claim: HandlerSearch.lua:102-114]. The photos of a page are
-- described in batches, outside any gate (Photos.describePage, issue #212), with LrTasks.yield() between
-- batches (PRD NFR-1). Collections are read inside one read gate, as Automaat does [upstream claim:
-- vendor\automaat\plugin\LightroomMCP.lrplugin\HandlerCollections.lua:18-44].

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local KeywordMove = require 'KeywordMove'
local KeywordTree = require 'KeywordTree'
local Photos = require 'Photos'

local Library = {}

-- The largest page the engine asks for (engine\src\library\search.ts MAX_PAGE).
Library.MAX_PAGE = 500

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function wholeNumber(v, min, max)
    return type(v) == "number" and v == math.floor(v) and v >= min and (max == nil or v <= max)
end

-- The photos of the collection with this local id, or nil plus an error. getCollectionByLocalIdentifier
-- does not find a published collection [handle: docs\reports\phase11\SOURCE-326.md, "Collections made by hand"]; it
-- also finds collection sets [inference: a local identifier is "unique within this catalog",
-- https://lrc.mcor.dev/modules/LrCollection.html localIdentifier], so the type is checked.
local function collectionPhotos(catalog, id)
    local collection = catalog:getCollectionByLocalIdentifier(id) or catalog:getPublishedCollectionByLocalIdentifier(id)
    if not collection then return fail("unknown_collection", "no collection has id " .. tostring(id)) end
    local kind
    catalog:withReadAccessDo(function() kind = collection:type() end)
    if kind ~= "LrCollection" and kind ~= "LrSmartCollection" and kind ~= "LrPublishedCollection" then return fail("unknown_collection", "id " .. tostring(id) .. " is a " .. tostring(kind) .. ", not a collection") end
    -- After the gate (plugin 1.5.0): a smart collection's getPhotos searches (Transfer.describeCollection says why).
    return collection:getPhotos() or {}
end

-- The photos of the folder at this full path, or nil plus an error (plugin 0.22.0, issue #139 gap 2).
-- findPhotos' "folder" criterion matches a folder's name, not its path; getFolderByPath + getPhotos
-- took the path [handle: docs\reports\phase8.5\S11.md "Consequences"]. Both run outside any gate, as
-- S11 ran them [handle: plugin\spikes\S11.lrplugin\S11Stack.lua:60-68]. getPhotos(true), the
-- subfolders' photos too, is [unverified]: S11 ran getPhotos(false) only.
local function folderPhotos(catalog, path, includeChildren)
    local ok, folder = LrTasks.pcall(function() return catalog:getFolderByPath(path) end)
    if not ok then return fail("lookup_failed", "getFolderByPath: " .. tostring(folder), true) end
    if not folder then return fail("unknown_folder", "no folder in the catalog has the path " .. path) end
    local okPhotos, photos = LrTasks.pcall(function() return folder:getPhotos(includeChildren) end)
    if not okPhotos then return fail("read_failed", "getPhotos: " .. tostring(photos), true) end
    return photos or {}
end

local function intersect(photos, within)
    local keep = {}
    for _, photo in ipairs(within) do keep[photo.localIdentifier] = true end
    local out = {}
    for _, photo in ipairs(photos) do
        if keep[photo.localIdentifier] then out[#out + 1] = photo end
    end
    return out
end

local function isCriterion(c)
    return type(c) == "table" and type(c.criteria) == "string" and type(c.operation) == "string"
end

-- The search descriptor of the engine's criteria, all of them to match, or nil when one is not valid.
local function searchDescriptor(criteria)
    if type(criteria) ~= "table" then return nil end
    local desc = { combine = "intersect" }
    for i, c in ipairs(criteria) do
        desc[i] = c
        if type(c) == "table" and c.combine ~= nil then
            if c.combine ~= "union" or type(c.entries) ~= "table" or #c.entries == 0 then return nil end
            local any = { combine = "union" }
            for j, entry in ipairs(c.entries) do
                if not isCriterion(entry) then return nil end
                any[j] = entry
            end
            desc[i] = any
        elseif not isCriterion(c) then
            return nil
        end
    end
    return desc
end

function Library.searchPhotos(payload)
    local criteria = payload.criteria or {}
    local offset, limit, collectionId = payload.offset or 0, payload.limit or 100, payload.collection_id
    local desc = searchDescriptor(criteria)
    if not desc then return fail("bad_request", "criteria must be a list of { criteria, operation, value }, or { combine = union, entries } of them") end
    if not wholeNumber(offset, 0) or not wholeNumber(limit, 1, Library.MAX_PAGE) then
        return fail("bad_request", "offset must be a whole number from 0, limit from 1 to " .. Library.MAX_PAGE)
    end
    if collectionId ~= nil and not wholeNumber(collectionId, 0) then return fail("bad_request", "collection_id must be a whole number") end
    local folder = payload.folder
    if folder ~= nil and (type(folder) ~= "string" or folder == "") then return fail("bad_request", "folder must be a non-empty path") end
    local catalog = LrApplication.activeCatalog()
    local matches
    if #criteria > 0 then matches = catalog:findPhotos { searchDesc = desc } or {} end
    if collectionId ~= nil then
        local inCollection, err = collectionPhotos(catalog, collectionId)
        if not inCollection then return nil, err end
        matches = matches and intersect(matches, inCollection) or inCollection
    end
    if folder ~= nil then
        local inFolder, err = folderPhotos(catalog, folder, payload.include_subfolders == true)
        if not inFolder then return nil, err end
        matches = matches and intersect(matches, inFolder) or inFolder
    end
    if not matches then matches = catalog:getAllPhotos() or {} end
    local page = {}
    for i = offset + 1, math.min(offset + limit, #matches) do page[#page + 1] = matches[i] end
    return { count = #matches, photos = Photos.describePage(catalog, page, { where = true }) }
end

function Library.listCollections()
    local catalog = LrApplication.activeCatalog()
    local list, objects = {}, {}
    local function add(collection, setPath)
        list[#list + 1] = { local_id = collection.localIdentifier, name = collection:getName(), set_path = setPath,
            smart = collection:isSmartCollection() == true }
        objects[#list] = collection
    end
    local function walk(set, setPath)
        for _, collection in ipairs(set:getChildCollections() or {}) do add(collection, setPath) end
        for _, child in ipairs(set:getChildCollectionSets() or {}) do walk(child, setPath .. " / " .. child:getName()) end
    end
    catalog:withReadAccessDo(function()
        for _, collection in ipairs(catalog:getChildCollections() or {}) do add(collection, nil) end
        for _, set in ipairs(catalog:getChildCollectionSets() or {}) do walk(set, set:getName()) end
    end)
    -- Counted after the gate (plugin 1.5.0), as collectionPhotos reads them.
    for i, c in ipairs(list) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        c.photo_count = #(objects[i]:getPhotos() or {})
    end
    return { collections = list }
end

-- The whole tree is walked (outside any gate, KeywordTree.lua says why), or taken from the last walk
-- (KeywordTree.paths, 120 s; `refresh` = true walks again), and then filtered: `query` keeps the paths
-- that contain it, case aside. `cached` says whether the walk was reused.
function Library.listKeywords(payload)
    local offset, limit, query = payload.offset or 0, payload.limit or 100, payload.query
    if not wholeNumber(offset, 0) or not wholeNumber(limit, 1, Library.MAX_PAGE) then
        return fail("bad_request", "offset must be a whole number from 0, limit from 1 to " .. Library.MAX_PAGE)
    end
    if query ~= nil and (type(query) ~= "string" or query == "") then return fail("bad_request", "query must be a non-empty string") end
    local ok, all, cached, objects = LrTasks.pcall(KeywordTree.paths, LrApplication.activeCatalog(), payload.refresh == true)
    if not ok then return fail("read_failed", "keywords: " .. tostring(all), true) end
    local folded = query and KeywordTree.fold(query)
    local count, page, keywords = 0, {}, {}
    for i, path in ipairs(all) do
        if not folded or KeywordTree.fold(path):find(folded, 1, true) then
            count = count + 1
            if count > offset and #page < limit then page[#page + 1], keywords[#page + 1] = path, objects[i] end
        end
    end
    if payload.details ~= true then return { count = count, keywords = page, cached = cached } end
    local details = {}
    for i, keyword in ipairs(keywords) do
        if i % 50 == 0 then LrTasks.yield() end -- PRD NFR-1
        local okRead, d = LrTasks.pcall(KeywordMove.details, keyword)
        if not okRead then return fail("read_failed", page[i] .. ": " .. tostring(d) .. " (call again with refresh)", true) end
        details[i] = d
    end
    return { count = count, keywords = page, cached = cached, details = details }
end

-- Once a photo's earlier value is read, the command answers ok, so the engine always gets that value
-- back to put the photo back (Greptile, PR #57): a write gate that raises comes back as
-- `write_error`, a read-back that fails as `after_error` with no `after`. Returns the write's error
-- text, or nil.
local function written(fn)
    local ok, err = LrTasks.pcall(fn)
    if not ok then return tostring(err) end
    return nil
end

-- A photo's rating, 0 for none: getRawMetadata("rating") is "either nil or number of stars" [handle:
-- https://lrc.mcor.dev/modules/LrPhoto.html getRawMetadata], and returned nil for an unrated photo
-- [handle: LR_SDK_NOTES "Recorded in Phase 2", metadata keys]. Returns rating, or nil plus the error.
local function ratingOf(catalog, photo)
    local ok, value
    catalog:withReadAccessDo(function() ok, value = LrTasks.pcall(photo.getRawMetadata, photo, "rating") end)
    if not ok then return nil, tostring(value) end
    return value or 0
end

function Library.setRating(payload)
    local rating = payload.rating
    if not wholeNumber(rating, 0, 5) then return fail("bad_request", "rating must be a whole number from 0 to 5") end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = ratingOf(catalog, photo)
    if not before then return fail("read_failed", "rating: " .. err, true) end
    local writeErr
    if before ~= rating then
        writeErr = written(function()
            Gate.run(catalog, "AVG set rating", function()
                -- nil clears it: the SDK's rating is "either nil or number of stars" [handle: LrPhoto page,
                -- setRawMetadata], and Automaat writes nil for 0 [upstream claim: HandlerOrganization.lua:116-118].
                photo:setRawMetadata("rating", rating > 0 and rating or nil)
            end)
        end)
    end
    local after, afterErr = ratingOf(catalog, photo)
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, write_error = writeErr, after_error = afterErr }
end

-- A photo's keywords: KeywordTree.ofPhoto (moved there in plugin 0.22.0, so get_metadata reads them too).
local keywordsOf = KeywordTree.ofPhoto

-- Each added path's missing parents first, and its last level found case aside (KeywordTree.resolve),
-- then one gate adds and removes. A last level not found is made by createKeyword with returnExisting
-- true, which returns "an LrKeyword instance ... when a keyword with the specified name and parent
-- already exists" [handle: https://lrc.mcor.dev/modules/LrCatalog.html createKeyword], else creates
-- it. Removing takes a keyword off the photo only; the catalog keeps it (the SDK pages list no call
-- that deletes a keyword [handle: LrCatalog and LrKeyword pages above]).
local function writeKeywords(catalog, photo, toAdd, toRemove)
    local parents, leaves = KeywordTree.resolve(catalog, toAdd)
    Gate.run(catalog, "AVG set keywords", function()
        for i, parts in ipairs(toAdd) do
            -- createKeyword(name, synonyms, includeOnExport, parent, returnExisting) [handle: LrCatalog page].
            local keyword = leaves[i] or catalog:createKeyword(parts[#parts], {}, true, parents[i], true)
            if keyword then photo:addKeyword(keyword) end -- a nil shows in the read-back
        end
        for _, keyword in ipairs(toRemove) do photo:removeKeyword(keyword) end
    end)
end

-- `before` and `after` are the photo's keywords as paths ("Parent|Child"; a top-level one is its name).
-- A one-level name means the top-level keyword, to add and to remove (KeywordTree.changes).
-- `remove` nil takes off every keyword the photo holds that is not in `add`.
local function changeKeywords(payload, add, remove)
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = keywordsOf(catalog, photo)
    if not before then return fail("read_failed", "keywords: " .. err, true) end
    local toAdd, removeAt = KeywordTree.changes(before.paths, add, remove)
    local toRemove = {}
    for _, i in ipairs(removeAt) do toRemove[#toRemove + 1] = before.objects[i] end
    local writeErr
    if #toAdd + #toRemove > 0 then
        writeErr = written(function() writeKeywords(catalog, photo, toAdd, toRemove) end)
        KeywordTree.forget() -- a created keyword: list_keywords walks the tree again
    end
    local after, afterErr = keywordsOf(catalog, photo)
    return { uuid = d.uuid, filename = d.filename, before = before.paths, after = after and after.paths,
        write_error = writeErr, after_error = afterErr }
end

function Library.setKeywords(payload)
    local add, whyAdd = KeywordTree.parseList(payload.add)
    local remove, whyRemove = KeywordTree.parseList(payload.remove)
    if not add or not remove then return fail("bad_request", "add and remove: " .. tostring(whyAdd or whyRemove)) end
    if #add + #remove == 0 then return fail("bad_request", "name at least one keyword to add or remove") end
    return changeKeywords(payload, add, remove)
end

-- replace_keywords { photo_uuid, keywords, confirm = true } (issue #331): the photo ends up with exactly these
-- keywords, or with none, in one write. A command of its own: an older plugin refuses it instead of only adding.
function Library.replaceKeywords(payload)
    if payload.confirm ~= true then return fail("bad_request", "replace_keywords needs confirm: true") end
    if type(payload.keywords) ~= "table" then return fail("bad_request", "keywords must be a list") end
    local add, why = KeywordTree.parseList(payload.keywords)
    if not add then return fail("bad_request", "keywords: " .. tostring(why)) end
    return changeKeywords(payload, add, nil)
end

-- A photo's GPS position: Photos.gpsOf (moved there in plugin 0.21.0, so the listings read it too).
local gpsOf = Photos.gpsOf

local function coordinate(v, limit)
    return type(v) == "number" and v == v and v >= -limit and v <= limit
end

-- setRawMetadata("gps", { latitude, longitude }) in a write gate, as Automaat writes it [upstream
-- claim: plugin/LightroomMCP.lrplugin/HandlerMetadata.lua:217-223 at commit 9ba2ed6]; nil removes
-- the position: "Pass nil to 'unset'" [handle: https://lrc.mcor.dev/modules/LrPhoto.html
-- setRawMetadata, gps]. Automaat never writes nil. Both are [unverified] in our Lightroom until Jim's
-- check. Altitude (gpsAltitude) is neither read nor written.
function Library.setGps(payload)
    local clear = payload.clear == true
    if not clear and not (coordinate(payload.latitude, 90) and coordinate(payload.longitude, 180)) then
        return fail("bad_request", "latitude must be a number from -90 to 90 and longitude from -180 to 180, or clear must be true")
    end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = gpsOf(catalog, photo)
    if before == nil then return fail("read_failed", "gps: " .. err, true) end
    local want = (not clear) and { latitude = payload.latitude, longitude = payload.longitude } or nil
    local held = (want == nil and before == false)
        or (want ~= nil and before ~= false and before.latitude == want.latitude and before.longitude == want.longitude)
    local writeErr
    if not held then
        writeErr = written(function()
            Gate.run(catalog, "AVG set GPS", function() photo:setRawMetadata("gps", want) end)
        end)
    end
    local after, afterErr = gpsOf(catalog, photo)
    return { uuid = d.uuid, filename = d.filename, before = before, after = after, write_error = writeErr, after_error = afterErr }
end

return Library
