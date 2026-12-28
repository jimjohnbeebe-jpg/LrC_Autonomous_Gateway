-- Keywords addressed by their place in the keyword hierarchy (plugin 0.10.0, GitHub issue #60;
-- rewritten from Automaat's KeywordTree.lua and HandlerOrganization.lua at upstream commit 11c0b93,
-- MIT, see THIRD_PARTY_NOTICES.md). Library.lua's set_keywords and list_keywords use it.
--
-- A path names a keyword parent first, with "|" between the levels: "Places|Europe|Paris". Automaat
-- chose "|" as Lightroom's own hierarchy separator, which a keyword name cannot hold [upstream claim:
-- plugin/LightroomMCP.lrplugin/KeywordTree.lua:3-6 at 11c0b93]. A name without "|" is a path of one
-- level: a top-level keyword. Each level is trimmed; an empty level is refused. Names compare case
-- aside, folded with LrStringUtils.lower, which "properly converts characters outside the 7-bit ASCII
-- space" [handle: https://lrc.mcor.dev/modules/LrStringUtils.html lower], because Lightroom matches
-- keyword names so, createKeyword's returnExisting included [upstream claim: KeywordTree.lua:13-15 at
-- 11c0b93].
--
-- Reading the tree: catalog:getKeywords(), keyword:getChildren(), getName() and getParent() "must be
-- called from within an asynchronous task", and their pages name no gate [handle:
-- https://lrc.mcor.dev/modules/LrCatalog.html getKeywords; https://lrc.mcor.dev/modules/LrKeyword.html].
-- Automaat walks the tree inside a read gate [upstream claim: HandlerKeywords.lua:56 at 11c0b93]; here
-- the walk runs outside any gate, as rule 03 asks of catalog queries that may yield, since whether
-- these yield is [unverified]. Automaat found LrKeyword getters yielding [upstream claim: commit 11c0b93
-- message, "Yielding is not allowed within a C or metamethod call" from a sort comparator], so names
-- are read before sorting, never in a table.sort comparator. The walk yields by the clock
-- (YIELD_SECONDS), in the loop that reads the names too (PRD NFR-1, issue #325). A photo's own keywords get their paths outside the gate too
-- (KeywordTree.ofPhoto); plugin 0.8.0 read their names inside a read gate in Lightroom [handle: vault
-- LR_SDK_NOTES "Recorded in Phase 6", catalog search and metadata]. keyword:getAttributes(), whose table holds
-- keywordName, synonyms and includeOnExport [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\
-- modules\LrKeyword.html, getAttributes and setAttributes], is not used (issue #212): upstream reads it to save
-- getName plus getSynonyms per keyword [upstream claim: Automaat/lightroom-mcp 37a8ad5, HandlerKeywords.lua],
-- while this walk reads only getName, which it would replace one for one [inference].
--
-- Creating levels: a keyword made by createKeyword "is not available for access until that function
-- returns" [handle: LrCatalog page, createKeyword], so a new level cannot be the parent of another new
-- level in the same write gate (Automaat saw "bad argument #2 to 'format'" [upstream claim:
-- HandlerOrganization.lua:77-80 at 11c0b93]). resolve() opens one gate per depth that has a missing
-- parent; each such gate is one more "AVG set keywords" in Edit > Undo [inference: every named gate is
-- an Undo item, vault LR_SDK_NOTES "Recorded in Phase 6"]. It also finds an existing last level case
-- aside, so createKeyword never meets a case variant of a keyword that already exists.

local LrDate = import 'LrDate'
local LrStringUtils = import 'LrStringUtils'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Log = require 'Log'

local KeywordTree = {}

KeywordTree.SEPARATOR = "|"

-- The longest the walk runs on before it yields, unless one SDK call takes longer [inference: the figure].
local YIELD_SECONDS = 0.05
-- A walk that has not moved for this long is taken for dead (its task is gone), and nobody waits for it [inference].
local DEAD_SECONDS = 60

-- A name of 7-bit ASCII only is folded with Lua's string.lower, which gives the same result for those
-- characters [inference], so the walk makes one SDK call fewer per keyword (issue #212; that this saves time is
-- [inference]: LrStringUtils.lower is not a catalog getter); any other name goes to LrStringUtils.lower.
function KeywordTree.fold(s)
    if not s:find("[\128-\255]") then return string.lower(s) end
    return LrStringUtils.lower(s)
end

function KeywordTree.join(parts)
    return table.concat(parts, KeywordTree.SEPARATOR)
end

-- "A | B|C" -> { "A", "B", "C" }; or nil plus the reason ("A||B", "|A", "A|" and "" have an empty level).
function KeywordTree.split(path)
    if type(path) ~= "string" then return nil, "a keyword must be a string" end
    local parts = {}
    for segment in (path .. KeywordTree.SEPARATOR):gmatch("([^|]*)|") do
        local name = segment:match("^%s*(.-)%s*$")
        if name == "" then return nil, "keyword \"" .. path .. "\" has an empty level" end
        parts[#parts + 1] = name
    end
    return parts
end

-- The path of a keyword object, parent first.
function KeywordTree.pathOf(keyword)
    local names, current = {}, keyword
    while current do
        table.insert(names, 1, current:getName())
        current = current:getParent()
    end
    return KeywordTree.join(names)
end

-- The keywords in `v` (a list of names and paths, or nil), each split into its levels; or nil plus
-- the reason.
function KeywordTree.parseList(v)
    if v == nil then return {} end
    if type(v) ~= "table" then return nil, "must be lists of keywords" end
    local out = {}
    for _, s in ipairs(v) do
        local parts, why = KeywordTree.split(s)
        if not parts then return nil, why end
        out[#out + 1] = parts
    end
    return out
end

-- What set_keywords writes, from the photo's keyword paths before the call. Every keyword is a path,
-- matched case aside; a one-level name is the top-level keyword of that name, for adding and removing
-- alike, never a deeper keyword of the same name. So removing what was added puts the photo back.
--   toAdd: each path to add that the photo does not hold, once;
--   removeAt: the positions in `paths` of the keywords to take off; with `remove` nil (replace_keywords,
--   issue #331) those of every keyword not in `add`.
function KeywordTree.changes(paths, add, remove)
    local held, toAdd, wanted = {}, {}, {}
    for _, path in ipairs(paths) do held[KeywordTree.fold(path)] = true end
    for _, parts in ipairs(add) do
        local k = KeywordTree.fold(KeywordTree.join(parts))
        wanted[k] = true
        if not held[k] then
            held[k] = true
            toAdd[#toAdd + 1] = parts
        end
    end
    local removing, removeAt = {}, {}
    for _, parts in ipairs(remove or {}) do removing[KeywordTree.fold(KeywordTree.join(parts))] = true end
    for i, path in ipairs(paths) do
        local k = KeywordTree.fold(path)
        if removing[k] or (remove == nil and not wanted[k]) then removeAt[#removeAt + 1] = i end
    end
    return toAdd, removeAt
end

local function children(catalog, parent)
    if parent then return parent:getChildren() or {} end
    return catalog:getKeywords() or {}
end

local function findChild(catalog, parent, name)
    local folded = KeywordTree.fold(name)
    for _, child in ipairs(children(catalog, parent)) do
        if KeywordTree.fold(child:getName()) == folded then return child end
    end
    return nil
end
KeywordTree.findChild = findChild

-- The keyword at `parts` (its levels, matched case aside), or nil; nothing is created (plugin 1.5.0,
-- KeywordEdit.lua). Read outside any gate, as the walk below.
function KeywordTree.find(catalog, parts)
    local current = nil
    for _, name in ipairs(parts) do
        current = findChild(catalog, current, name)
        if not current then return nil end
    end
    return current
end

-- Every keyword under `parent` (nil: the whole tree) appended to `out` as its path, depth first, a
-- parent before its children, siblings in folded-name order, so that pages follow on stably. `w` is the
-- walk's record (KeywordTree.paths): `at`, when it last yielded, and for the log `gap`, the longest time
-- between two yields, and `siblings`, the longest list of children; `objects`: the keywords, in the order of `out`.
local function pause(w)
    local now = LrDate.currentTime()
    if now - w.at < YIELD_SECONDS then return end
    w.gap = math.max(w.gap, now - w.at)
    LrTasks.yield()
    w.at = LrDate.currentTime()
end

function KeywordTree.walk(catalog, parent, prefix, out, w)
    local kids = {}
    for _, child in ipairs(children(catalog, parent)) do
        local name = child:getName()
        kids[#kids + 1] = { keyword = child, name = name, folded = KeywordTree.fold(name) }
        pause(w)
    end
    w.siblings = math.max(w.siblings, #kids)
    table.sort(kids, function(a, b)
        if a.folded ~= b.folded then return a.folded < b.folded end
        return a.name < b.name
    end)
    for _, kid in ipairs(kids) do
        local path = prefix .. kid.name
        out[#out + 1] = path
        w.objects[#out] = kid.keyword
        pause(w)
        KeywordTree.walk(catalog, kid.keyword, path .. KeywordTree.SEPARATOR, out, w)
    end
    return out
end

-- The whole tree's paths (KeywordTree.walk), kept for CACHE_SECONDS on _G (rule 03: plugin state lives there)
-- with the time it was walked, and walked again with `refresh` (list_keywords refresh = true). A walk of Jim's
-- 16-17 thousand keywords takes 10-18 s [handle: docs\reports\phase11\PERF.md "Numbers", list_keywords;
-- vault LR_SDK_NOTES "Recorded in Phase 6", keywords: 17555 ms], so lr_list_keywords pages through one walk.
-- Every keyword write this plugin makes drops it (KeywordTree.forget: Library.lua set_keywords, KeywordEdit.lua
-- rename, Import.lua import); a keyword changed by hand in Lightroom shows once the walk is older than CACHE_SECONDS [inference:
-- nothing here hears of that change]. The keyword objects are kept with the paths, so that a page's flags and synonyms
-- are read without finding each keyword again (issue #376). A call that comes while a walk runs waits for it and takes its paths,
-- unless a keyword was written since it began (issue #325). Returns the paths, whether they came from the cache, and the keywords.
KeywordTree.CACHE_SECONDS = 120 -- [stated: Jim, 2026-10-28, "Go with recommendation": 120 s]
function KeywordTree.paths(catalog, refresh)
    local kept, now = _G.LrCAVG_KeywordPaths, LrDate.currentTime()
    if not refresh and kept and kept.objects and now - kept.at < KeywordTree.CACHE_SECONDS then return kept.paths, true, kept.objects end
    local running = _G.LrCAVG_KeywordWalk
    if running and running.writes == _G.LrCAVG_KeywordWrites then
        while not running.done and LrDate.currentTime() - running.at < DEAD_SECONDS do LrTasks.sleep(0.05) end
        if running.paths and running.writes == _G.LrCAVG_KeywordWrites then return running.paths, false, running.objects end
        now = LrDate.currentTime()
    end
    local w = { at = now, gap = 0, siblings = 0, objects = {}, writes = _G.LrCAVG_KeywordWrites }
    _G.LrCAVG_KeywordWalk = w
    local ok, paths = LrTasks.pcall(KeywordTree.walk, catalog, nil, "", {}, w) -- yields: a write may run meanwhile
    local ended = LrDate.currentTime()
    w.done, w.paths, w.gap = true, ok and paths or nil, math.max(w.gap, ended - w.at)
    if _G.LrCAVG_KeywordWalk == w then _G.LrCAVG_KeywordWalk = nil end
    Log.info(string.format("keywords: walk %s after %d ms, %d keywords, longest list %d, longest time without a yield %d ms",
        ok and "done" or "failed", (ended - now) * 1000, ok and #paths or 0, w.siblings, w.gap * 1000))
    if not ok then error(paths, 0) end
    if w.writes == _G.LrCAVG_KeywordWrites then _G.LrCAVG_KeywordPaths = { paths = paths, objects = w.objects, at = now } end
    return paths, false, w.objects
end

function KeywordTree.forget()
    _G.LrCAVG_KeywordPaths = nil
    _G.LrCAVG_KeywordWrites = (_G.LrCAVG_KeywordWrites or 0) + 1
end

local function prefixKey(parts, depth)
    return KeywordTree.fold(KeywordTree.join({ unpack(parts, 1, depth) }))
end

-- For each path in `paths` (lists of levels): `parents[i]`, the keyword its last level goes under (nil
-- for a top-level name; else found case aside, or created), and `leaves[i]`, that last level when it
-- exists already (found case aside), else nil for the caller to create. Missing parents are created
-- depth by depth, one write gate per depth, each level once even when several paths share it. Raises
-- when Lightroom creates no keyword. A list of one-level names opens no gate here.
function KeywordTree.resolve(catalog, paths)
    local known, deepest = {}, 0
    for _, parts in ipairs(paths) do deepest = math.max(deepest, #parts - 1) end
    for depth = 1, deepest do
        local missing = {}
        for _, parts in ipairs(paths) do
            local k = prefixKey(parts, depth)
            if #parts > depth and not known[k] and not missing[k] then
                local parent = known[prefixKey(parts, depth - 1)] -- nil at depth 1: the top level
                known[k] = findChild(catalog, parent, parts[depth])
                if not known[k] then missing[k] = { parent = parent, name = parts[depth] } end
            end
        end
        if next(missing) then
            Gate.run(catalog, "AVG set keywords", function()
                for k, level in pairs(missing) do
                    -- createKeyword(name, synonyms, includeOnExport, parent, returnExisting) [handle: LrCatalog page].
                    known[k] = catalog:createKeyword(level.name, {}, true, level.parent, true)
                end
            end)
            for k, level in pairs(missing) do
                if not known[k] then error("Lightroom created no keyword \"" .. level.name .. "\"") end
            end
        end
    end
    local parents, leaves = {}, {}
    for i, parts in ipairs(paths) do
        parents[i] = known[prefixKey(parts, #parts - 1)]
        leaves[i] = findChild(catalog, parents[i], parts[#parts])
    end
    return parents, leaves
end

-- A photo's keywords: { paths, objects } in the same order, or nil plus the error (Library.lua
-- set_keywords, Metadata.lua get_metadata; it lived in Library.lua until plugin 0.22.0).
-- getRawMetadata("keywords") is "the list of keyword objects for the photo" [handle:
-- https://lrc.mcor.dev/modules/LrPhoto.html], read in a read gate as every metadata read here; the
-- paths (getName, getParent) are read outside it, by this file's rule for keyword getters.
function KeywordTree.ofPhoto(catalog, photo)
    local ok, list
    catalog:withReadAccessDo(function() ok, list = LrTasks.pcall(photo.getRawMetadata, photo, "keywords") end)
    if not ok then return nil, tostring(list) end
    return KeywordTree.listed(list)
end

-- { paths, objects } for a list of keyword objects (getRawMetadata's "keywords"), or nil plus the error.
-- One LrTasks.pcall for the whole list, not one per keyword (issue #212: about 1 ms each [upstream claim:
-- Automaat/lightroom-mcp 37a8ad5, CLAUDE.md]); a keyword whose path fails still fails the whole read.
function KeywordTree.listed(list)
    local paths, objects = {}, {}
    local ok, err = LrTasks.pcall(function()
        for _, keyword in ipairs(list or {}) do
            paths[#paths + 1] = KeywordTree.pathOf(keyword)
            objects[#objects + 1] = keyword
        end
    end)
    if not ok then return nil, tostring(err) end
    return { paths = paths, objects = objects }
end

return KeywordTree
