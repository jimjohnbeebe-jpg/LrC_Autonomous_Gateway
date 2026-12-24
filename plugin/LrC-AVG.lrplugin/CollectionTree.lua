-- Changing a collection in place and deleting a collection set (GitHub issue #309 group 1; upstream's
-- rename_collection, move_collection, set_smart_collection_rules and delete_collection_set [upstream claim:
-- Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerCollections.lua:297-310, 540-771], MIT, see
-- THIRD_PARTY_NOTICES.md). Each handler runs in its own task (Dispatch.lua) and returns a result table, or nil
-- plus an error table.
--
-- edit_collection { collection_id, new_name, parent_path, criteria }: at least one of the last three. parent_path is
--   the path of an existing set, "" for the top level. One write gate checks the destination and writes; `before`
--   and `after` are CollectionEdit.describe, `after` read once the gate is closed. Whether the rules may be replaced
--   is the engine's check (engine\src\library\search-rules.ts).
-- delete_collection_set { path, delete_contents }: what is in the set is deleted explicitly, collections first, then
--   sets, deepest first, then the set. `collections` is CollectionEdit.before of each, `sets` the paths, `remaining`
--   what the read-back still finds.
--
-- A set is named by the path list_collections shows ("Set / Subset"). A set whose own name holds a "/" can read like a
-- nested one, so a path that fits more than one set is refused (ambiguous_set). Sets are told apart by path, not by
-- localIdentifier, which the SDK page allows only inside a write gate [handle: D:\Developer\LightRoom Classic Dev
-- Kit\API Reference\modules\LrCollectionSet.html, localIdentifier].
--
-- SDK: setName returns "false if there is already a collection or collection set with the same name and parent";
-- setParent takes nil for the top level; setSearchDescription, like both, needs a write gate [handle: modules\
-- LrCollection.html]. "If an error is thrown during the function, any changes made to the database are rolled back"
-- [handle: modules\LrCatalog.html, withWriteAccessDo]; the answer still says only what was read back. Published
-- collections have types of their own, "LrPublishedCollection" [handle: modules\LrPublishedCollection.html, type()] and
-- "LrPublishedCollectionSet" [handle: modules\LrPublishedCollectionSet.html, type()]: a set holding one is refused.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local CollectionEdit = require 'CollectionEdit'
local Gate = require 'Gate'
local KeywordTree = require 'KeywordTree'
local Transfer = require 'Transfer'

local CollectionTree = {}

local function problem(code, message, recoverable)
    return { code = code, message = message, recoverable = recoverable == true }
end

local function joined(prefix, name)
    return prefix and (prefix .. " / " .. name) or name
end

-- A path as it is compared: case aside, and spaces around "/" and at the ends aside.
local function key(path)
    return (KeywordTree.fold(path):gsub("%s*/%s*", "/"):gsub("^%s+", ""):gsub("%s+$", ""))
end

local function published(object)
    return tostring(object:type()):find("Published", 1, true) ~= nil
end

-- fn(set, path) for every collection set under `owner`, a parent before its children. Runs inside the caller's gate.
local function eachSet(owner, prefix, fn)
    for _, set in ipairs(owner:getChildCollectionSets() or {}) do
        local path = joined(prefix, set:getName())
        fn(set, path)
        eachSet(set, path, fn)
    end
end

-- The one set at `path` and its path as shown, or nil plus the error. Runs inside the caller's gate.
local function findSet(catalog, path)
    local want, found, shown, count = key(path), nil, nil, 0
    eachSet(catalog, nil, function(set, p)
        if key(p) == want then found, shown, count = set, p, count + 1 end
    end)
    if count == 0 then return nil, problem("unknown_set", "no collection set is at " .. path .. " (lr_list_collections shows each collection's set)") end
    if count > 1 then
        return nil, problem("ambiguous_set", count .. " collection sets read as " .. path .. " (one has a / in its own name): rename one in Lightroom first")
    end
    return found, shown
end

-- True when `owner` (a set or the catalog) holds a set, or a collection other than `id`, of that name, case aside.
local function taken(owner, name, id)
    local want = KeywordTree.fold(name)
    for _, set in ipairs(owner:getChildCollectionSets() or {}) do
        if KeywordTree.fold(set:getName()) == want then return true end
    end
    for _, collection in ipairs(owner:getChildCollections() or {}) do
        if collection.localIdentifier ~= id and KeywordTree.fold(collection:getName()) == want then return true end
    end
    return false
end

-- Renames and moves the collection, inside the write gate; returns the refusal, nothing written, or nil. A name or
-- place it already has is not written. When its old place holds the new name, it moves before it is renamed.
local function place(catalog, collection, before, newName, parentPath)
    local parent = collection:getParent()
    local target, moving = parent, false
    if parentPath == "" then
        target, moving = nil, parent ~= nil
    elseif parentPath then
        local set, shown = findSet(catalog, parentPath)
        if not set then return shown end
        target, moving = set, key(shown) ~= key(before.set_path or "")
    end
    local name = newName or before.name
    local renaming = name ~= before.name
    if not renaming and not moving then return nil end
    if taken(target or catalog, name, before.local_id) then
        return problem("already_exists", "a collection or collection set named " .. name .. " is already there: give another name or place")
    end
    local function move()
        if collection:setParent(target) == false then error("Lightroom refused to move the collection", 0) end
    end
    local moveFirst = moving and renaming and taken(parent or catalog, name, before.local_id)
    if moveFirst then move() end
    if renaming and collection:setName(name) == false then error("Lightroom refused the name " .. name, 0) end
    if moving and not moveFirst then move() end
    return nil
end

local function badEdit(name, parentPath, criteria)
    if name == nil and parentPath == nil and criteria == nil then return problem("bad_request", "give new_name, parent_path or criteria") end
    if name ~= nil then
        local bad = Transfer.badName(name, {})
        if bad then return bad end
        if name:find("/", 1, true) then return problem("bad_request", "new_name is one name, with no /") end
    end
    if parentPath ~= nil and type(parentPath) ~= "string" then return problem("bad_request", "parent_path must be a string") end
    if criteria ~= nil and not CollectionEdit.validCriteria(criteria) then
        return problem("bad_request", "criteria must be a non-empty list of { criteria, operation, value }")
    end
    return nil
end

function CollectionTree.edit(payload)
    local name, parentPath, criteria = payload.new_name, payload.parent_path, payload.criteria
    local bad = badEdit(name, parentPath, criteria)
    if bad then return nil, bad end
    local catalog = LrApplication.activeCatalog()
    local collection, unknown = CollectionEdit.target(catalog, payload.collection_id)
    if not collection then return nil, unknown end
    local before, unread = CollectionEdit.describe(catalog, collection)
    if not before then return nil, unread end
    local refusal
    local ok, status, busy = LrTasks.pcall(Gate.write, catalog, "AVG edit collection", function()
        refusal = place(catalog, collection, before, name, parentPath)
        if not refusal and criteria then collection:setSearchDescription(CollectionEdit.searchDesc(criteria)) end
    end)
    if ok and not status then return nil, busy end
    if refusal then return nil, refusal end
    local after, afterErr
    local okAfter, raised = LrTasks.pcall(function()
        after, afterErr = CollectionEdit.describe(catalog, catalog:getCollectionByLocalIdentifier(before.local_id))
    end)
    return { before = before, after = after, write_error = (not ok) and tostring(status) or nil,
        after_error = (not okAfter) and tostring(raised) or (afterErr and afterErr.message) or nil }
end

-- What is in `set`: `collections`, `sets` deepest first with their `paths`, `published` when one is a published one, and
-- `listed`, one line per item, to tell whether two readings are the same. Runs inside the caller's gate.
local function contentsOf(set, path, out)
    out = out or { collections = {}, sets = {}, paths = {}, listed = {}, published = false }
    out.published = out.published or published(set)
    for _, collection in ipairs(set:getChildCollections() or {}) do
        out.published = out.published or published(collection)
        out.collections[#out.collections + 1] = collection
        out.listed[#out.listed + 1] = tostring(collection.localIdentifier) .. " " .. joined(path, collection:getName())
    end
    for _, child in ipairs(set:getChildCollectionSets() or {}) do
        local childPath = joined(path, child:getName())
        contentsOf(child, childPath, out)
        out.sets[#out.sets + 1] = child
        out.paths[#out.paths + 1] = childPath
        out.listed[#out.listed + 1] = "set " .. childPath
    end
    return out
end

local function sameContents(a, b)
    table.sort(a.listed)
    table.sort(b.listed)
    return table.concat(a.listed, "\n") == table.concat(b.listed, "\n")
end

-- Which of the planned collections (by id) and sets (by path) are still in the catalog.
local function remaining(catalog, collections, paths)
    local left, planned = { collections = {}, sets = {} }, {}
    for _, c in ipairs(collections) do
        if catalog:getCollectionByLocalIdentifier(c.local_id) then left.collections[#left.collections + 1] = c.local_id end
    end
    for _, path in ipairs(paths) do planned[path] = true end
    catalog:withReadAccessDo(function()
        eachSet(catalog, nil, function(_, path)
            if planned[path] then left.sets[#left.sets + 1] = path end
        end)
    end)
    return left
end

-- CollectionEdit.before of every collection, at most MAX_MEMBERS uuids in all; or nil plus the error.
local function beforeAll(catalog, collections)
    local all, room = {}, CollectionEdit.MAX_MEMBERS
    for i, collection in ipairs(collections) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local d, err = CollectionEdit.before(catalog, collection, room)
        if not d then return nil, err end
        room = room - #(d.member_uuids or {})
        all[i] = d
    end
    return all
end

function CollectionTree.deleteSet(payload)
    local path = payload.path
    if type(path) ~= "string" or not path:find("%S") then return nil, problem("bad_request", "path must be a collection set's path") end
    local catalog = LrApplication.activeCatalog()
    local set, shown, contents
    catalog:withReadAccessDo(function()
        set, shown = findSet(catalog, path)
        if set then contents = contentsOf(set, shown) end
    end)
    if not set then return nil, shown end
    if contents.published then return nil, problem("published_collection", shown .. " belongs to a publish service: change it in Lightroom") end
    if #contents.collections + #contents.sets > 0 and payload.delete_contents ~= true then
        return nil, problem("set_not_empty", shown .. " holds " .. #contents.collections .. " collections and " .. #contents.sets ..
            " collection sets, inner sets counted too: delete_contents: true deletes them with it")
    end
    local collections, unread = beforeAll(catalog, contents.collections)
    if not collections then return nil, unread end
    local refusal
    local ok, status, busy = LrTasks.pcall(Gate.write, catalog, "AVG delete collection set", function()
        -- Read again inside the gate that deletes, so that what goes is what `collections` and `sets` say.
        local now, nowShown = findSet(catalog, path)
        local inside = now and contentsOf(now, nowShown)
        if not inside or inside.published or not sameContents(inside, contents) then
            refusal = problem("set_changed", shown .. " changed while it was read, so nothing was deleted: call again", true)
            return
        end
        for _, collection in ipairs(inside.collections) do collection:delete() end
        for _, child in ipairs(inside.sets) do child:delete() end
        now:delete()
    end)
    if ok and not status then return nil, busy end
    if refusal then return nil, refusal end
    local paths = { shown }
    for _, p in ipairs(contents.paths) do paths[#paths + 1] = p end
    local okLeft, left = LrTasks.pcall(remaining, catalog, collections, paths)
    return { path = shown, sets = paths, collections = collections, remaining = okLeft and left or nil,
        write_error = (not ok) and tostring(status) or nil, after_error = (not okLeft) and tostring(left) or nil }
end

return CollectionTree
