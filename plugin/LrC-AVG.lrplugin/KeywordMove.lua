-- Moving a keyword in the keyword tree and its Include on Export flag (GitHub issue #376). Keywords are named by path,
-- as everywhere (KeywordTree.lua).
--
-- edit_keyword { path, parent_path, create_parents, include_on_export }: at least one of parent_path ("" for the top
--   level) and include_on_export. Refused before anything is written: a parent that does not exist (unknown_parent),
--   unless create_parents makes its missing levels; a move under itself or under a keyword below it (move_into_itself);
--   a keyword of that name already there, case aside (keyword_exists): a move never merges keywords.
--   `before` and `after`: { path, include_on_export, children, photo_count }, `after` read back once the gates are
--   closed; `created`: the paths of the levels made.
-- KeywordMove.details(keyword): what list_keywords answers per keyword with details = true.
--
-- SDK: keyword:setParent(parent), "nil to move the keyword to the top level", first in 13.0, "must be called from
-- within an asynchronous task"; the page names no write gate [handle: https://lrc.mcor.dev/modules/LrKeyword.html,
-- setParent, read 2026-12-28]. A catalog change without one is unlikely [inference], so the move runs in a gate, and
-- once more outside it only when Lightroom raised an error inside and the keyword did not move; the log says which one
-- moved it. The move works in Lightroom 16.1 [handle: docs\reports\phase11\KEYWORDS-376.md "Observed"]; by which of the two
-- ways is [unverified]. setAttributes leaves a nil field as it is, and
-- getAttributes returns the same table, with keywordType "person" for a face tag [handle: the same page].

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local KeywordTree = require 'KeywordTree'
local Log = require 'Log'

local KeywordMove = {}

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- By localIdentifier, not Lua identity, as KeywordEdit.lua says why.
local function same(a, b)
    if not a or not b then return a == b end
    return a == b or a.localIdentifier == b.localIdentifier
end

function KeywordMove.details(keyword)
    local a = keyword:getAttributes() or {}
    local synonyms = {}
    for i, s in ipairs(a.synonyms or {}) do synonyms[i] = s end
    return { include_on_export = a.includeOnExport == true, synonyms = synonyms, person = a.keywordType == "person" or nil }
end

local function stateOf(keyword)
    return {
        path = KeywordTree.pathOf(keyword),
        include_on_export = (keyword:getAttributes() or {}).includeOnExport == true,
        children = #(keyword:getChildren() or {}),
        photo_count = #(keyword:getPhotos() or {}),
    }
end

-- Where `keyword` would go: { parent (nil: the top level), missing (how many of its levels do not exist) }, or nil
-- plus the error. Walking down to the parent meets `keyword` exactly when the parent is it or lies below it.
local function target(catalog, keyword, parts, create)
    local current, missing = nil, 0
    for i, name in ipairs(parts) do
        local child = KeywordTree.findChild(catalog, current, name)
        if not child then missing = #parts - i + 1 break end
        if same(child, keyword) then return fail("move_into_itself", "a keyword cannot move under itself or under a keyword below it") end
        current = child
    end
    if missing > 0 and not create then
        return fail("unknown_parent", "no keyword at " .. KeywordTree.join(parts) .. " (lr_list_keywords lists the paths; create_parents: true makes it)")
    end
    if missing == 0 then
        local clash = KeywordTree.findChild(catalog, current, keyword:getName())
        if clash and not same(clash, keyword) then
            return fail("keyword_exists", "a keyword " .. KeywordTree.pathOf(clash) .. " is already there: a move cannot merge keywords")
        end
    end
    return { parent = current, missing = missing }
end

-- Makes the missing levels of `parts`; answers the last one and the paths made. Raises when Lightroom makes none.
local function makeParent(catalog, parts, missing, name)
    local path = { unpack(parts) }
    path[#path + 1] = name -- resolve() makes every level but the last
    local parents = KeywordTree.resolve(catalog, { path })
    local created, level = {}, parents[1]
    for _ = 1, missing do
        table.insert(created, 1, KeywordTree.pathOf(level))
        level = level:getParent()
    end
    return parents[1], created
end

-- The paths of the last `missing` levels of `parts` that exist now: what a makeParent that raised had already made.
local function madeOf(catalog, parts, missing)
    local made, current = {}, nil
    for i, name in ipairs(parts) do
        current = KeywordTree.findChild(catalog, current, name)
        if not current then break end
        if i > #parts - missing then made[#made + 1] = KeywordTree.pathOf(current) end
    end
    return made
end

-- Moves the keyword; returns the error text, or nil.
local function move(catalog, keyword, parent)
    local ran = false
    local function set()
        ran = true
        if keyword:setParent(parent) == false then error("Lightroom refused to move the keyword", 0) end
    end
    local ok, err = LrTasks.pcall(Gate.run, catalog, "AVG move keyword", set)
    if not ok and ran and not same(keyword:getParent(), parent) then
        Log.info("keywords: setParent inside a write gate failed: " .. tostring(err))
        ok = LrTasks.pcall(set)
        if ok then Log.info("keywords: setParent outside a write gate worked") end
    end
    if not ok then return tostring(err) end
    return nil
end

local function setExport(catalog, keyword, include)
    local ok, err = LrTasks.pcall(Gate.run, catalog, "AVG keyword Include on Export", function()
        if not keyword:setAttributes({ includeOnExport = include }) then error("Lightroom refused the Include on Export flag", 0) end
    end)
    if not ok then return tostring(err) end
    return nil
end

-- The payload's keyword path and parent path as levels ({} for the top level, nil when no move is asked), or nil plus the error.
local function parse(payload)
    local include, parent = payload.include_on_export, nil
    if payload.parent_path == nil and include == nil then return fail("bad_request", "give parent_path or include_on_export") end
    if include ~= nil and type(include) ~= "boolean" then return fail("bad_request", "include_on_export must be true or false") end
    local parts, why = KeywordTree.split(payload.path)
    if not parts then return fail("bad_request", "path: " .. tostring(why)) end
    if payload.parent_path == "" then parent = {}
    elseif payload.parent_path ~= nil then
        parent, why = KeywordTree.split(payload.parent_path)
        if not parent then return fail("bad_request", "parent_path: " .. tostring(why)) end
    end
    return { path = parts, parent = parent }
end

function KeywordMove.edit(payload)
    local want, err = parse(payload)
    if not want then return nil, err end
    local catalog = LrApplication.activeCatalog()
    local keyword = KeywordTree.find(catalog, want.path)
    if not keyword then return fail("unknown_keyword", "no keyword at " .. KeywordTree.join(want.path) .. " (lr_list_keywords lists the paths)") end
    local okRead, before = LrTasks.pcall(stateOf, keyword)
    if not okRead then return fail("read_failed", "keyword: " .. tostring(before), true) end
    local created, writeErr = {}, nil
    if want.parent then
        local to
        to, err = target(catalog, keyword, want.parent, payload.create_parents == true)
        if not to then return nil, err end
        if to.missing > 0 then
            local ok, parent, made = LrTasks.pcall(makeParent, catalog, want.parent, to.missing, keyword:getName())
            KeywordTree.forget()
            if ok then
                to.parent, created = parent, made
            else
                local why = "the new parent keyword could not be made: " .. tostring(parent)
                local okMade, partly = LrTasks.pcall(madeOf, catalog, want.parent, to.missing)
                -- With some levels made, the answer names them: they stay in the Keyword List.
                if okMade and #partly == 0 then return fail("write_failed", why, true) end
                created, writeErr = okMade and partly or {}, why .. (okMade and "" or " (whether a part of it was made could not be read)")
            end
        end
        if not writeErr and not same(keyword:getParent(), to.parent) then
            writeErr = move(catalog, keyword, to.parent)
            KeywordTree.forget() -- list_keywords walks the tree again
        end
    end
    if not writeErr and payload.include_on_export ~= nil and payload.include_on_export ~= before.include_on_export then
        writeErr = setExport(catalog, keyword, payload.include_on_export)
        KeywordTree.forget()
    end
    local okAfter, after = LrTasks.pcall(stateOf, keyword)
    return { before = before, after = okAfter and after or nil, after_error = (not okAfter) and tostring(after) or nil,
        created = created, write_error = writeErr }
end

return KeywordMove
