-- One photo at a time in Develop, then Lightroom's view put back (issue #214). LrDevelopController acts on the
-- photo active in Develop only ("Must be called while the Develop module is active" [handle: API Reference\modules\
-- LrDevelopController.html, every function used here, SDK 15.2]), one call at a time. Extracted from Denoise.lua
-- (issue #190), whose shape upstream's DevelopSession.withPhoto/run also has [upstream claim: Automaat/lightroom-mcp
-- 1040453, plugin\LightroomMCP.lrplugin\DevelopSession.lua]. withPhoto, under the selection lock (Catalog.exclusive):
--   1. notes the module, the sources and the selection;
--   2. switches to Develop (Develop.toDevelop; not when `develop` is false) and selects the photo alone, through
--      its own folder, then All Photographs, when it is outside the current source;
--   3. runs `fn(owns)` and returns its result table;
--   4. puts back the module, the sources and the selection, whatever happened.
-- A switch or a selection that fails answers { status = "failed" | "skipped", reason } without running `fn`.
-- getActiveSources and setActiveSources are [upstream claim] and [unverified] here until Jim's `npm run denoise:check`
-- (Denoise.lua header); the module switch is LR_SDK_NOTES "Recorded in Phase 9" (Denoise ran through it).

local LrApplication = import 'LrApplication'
local LrApplicationView = import 'LrApplicationView'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrSelection = import 'LrSelection'
local LrTasks = import 'LrTasks'

local Catalog = require 'Catalog'
local Develop = require 'Develop'
local Folders = require 'Folders'
local Log = require 'Log'
local Photos = require 'Photos'

local DevelopSession = {}

-- Upstream's waits [upstream claim: DevelopSession.lua SELECT_TIMEOUT_SECONDS, QUICK_SELECT_SECONDS (4a32e33),
-- POLL_SECONDS]: 3 s in the current source, then 10 s in each source switched to.
local SELECT_SECONDS, QUICK_SECONDS, POLL_SECONDS = 10, 3, 0.1
-- The put-back of a selection after a source switch: again each second until it held 0.5 s, 5 s at most [inference: the figures].
local HOLD_SECONDS, AGAIN_SECONDS, RESTORE_SECONDS = 0.5, 1, 5

function DevelopSession.waitFor(done, seconds)
    local t0 = LrDate.currentTime()
    while LrDate.currentTime() - t0 < seconds do
        if done() then return true end
        LrTasks.sleep(POLL_SECONDS)
    end
    return done()
end

-- The module, the sources and the selection, and their put-back (Remove.lua puts back only the surviving photos).
function DevelopSession.captureView(catalog)
    local active = catalog:getTargetPhoto()
    local okSources, sources = LrTasks.pcall(function() return catalog:getActiveSources() end)
    return { module = LrApplicationView.getCurrentModuleName(), sources = okSources and sources or nil, active = active, selection = active and catalog:getTargetPhotos() or nil }
end

local function isSelected(catalog, active, selection)
    local now = catalog:getTargetPhoto()
    if not now or now.localIdentifier ~= active.localIdentifier then return false end
    local selected, want = catalog:getTargetPhotos() or {}, {}
    if #selected ~= #selection then return false end
    for _, p in ipairs(selection) do want[p.localIdentifier] = true end
    for _, p in ipairs(selected) do if not want[p.localIdentifier] then return false end end
    return true
end

-- After a source switch one selection does not always hold: after a removal in the photos' own folder the read-back
-- 0.7 s later was another photo [handle: docs\reports\phase11\DEVELOP-CATALOG-D123\run3\, LrC 16.1].
local function selectAgain(catalog, active, selection, switchedSource)
    local t0 = LrDate.currentTime()
    repeat
        LrTasks.pcall(function() catalog:setSelectedPhotos(active, selection) end)
        if not switchedSource then return end
        local since
        local held = DevelopSession.waitFor(function()
            if not isSelected(catalog, active, selection) then since = nil; return false end
            since = since or LrDate.currentTime()
            return LrDate.currentTime() - since >= HOLD_SECONDS
        end, AGAIN_SECONDS)
        if held then return end
    until LrDate.currentTime() - t0 >= RESTORE_SECONDS
    Log.info("restore: the selection from before did not hold")
end

function DevelopSession.restoreView(catalog, view, switchedSource)
    if switchedSource and view.sources then LrTasks.pcall(function() catalog:setActiveSources(view.sources) end) end
    if view.active then
        selectAgain(catalog, view.active, view.selection or { view.active }, switchedSource)
    else
        LrTasks.pcall(LrSelection.selectNone)
    end
    if view.module and view.module ~= LrApplicationView.getCurrentModuleName() then
        LrTasks.pcall(LrApplicationView.switchToModule, view.module)
    end
end

-- Select `photo` alone, again each second until it sticks (Lightroom drops a selection made while it is
-- still switching [upstream claim: Automaat PR #288]). In the current source, then in the photo's own folder, and only
-- then in All Photographs, which loads slowly on a large catalog [handle: Remove.lua selectExactly, a 21.9 s stall].
-- Returns ok, switchedSource.
local function selectAlone(catalog, photo)
    local function tryFor(seconds)
        return DevelopSession.waitFor(function() return Catalog.selectOnly(catalog, photo) end, seconds)
    end
    local function through(sources)
        return LrTasks.pcall(function() catalog:setActiveSources(sources) end) and tryFor(SELECT_SECONDS)
    end
    if tryFor(QUICK_SECONDS) then return true, false end
    local folders, why = Folders.of(catalog, { photo })
    if folders and through(folders) then return true, true end
    Log.info("select: through All Photographs, " .. (why or "the photo was not selected in its own folder"))
    return through({ catalog.kAllPhotos }), true
end

-- Steps 1-4 above. `name` names the lock holder; `develop` false keeps the module (a virtual copy needs no Develop).
-- Returns fn's result table, or nil plus the lock's busy error.
function DevelopSession.withPhoto(name, catalog, photo, fn, develop)
    return Catalog.exclusive(name, function(owns)
        local view = DevelopSession.captureView(catalog)
        local switched = false
        local ok, result = LrTasks.pcall(function()
            if develop ~= false then
                local notDevelop = Develop.toDevelop()
                if notDevelop then return { status = "failed", reason = notDevelop.message } end
            end
            local selected
            selected, switched = selectAlone(catalog, photo)
            if not selected then return { status = "skipped", reason = "Lightroom did not select the photo" .. (develop ~= false and " in Develop" or "") } end
            return fn(owns)
        end)
        DevelopSession.restoreView(catalog, view, switched)
        if not ok then error(result, 0) end
        return result
    end)
end

-- select_photo { uuid, expect, in_develop }: Catalog.selectPhoto, or with in_develop the photo opened in Develop and left
-- there, for a check whose photos are outside the source shown: selectOnly alone then selects nothing [handle: docs\reports\phase11\DEVELOP-309.md "Run 1"].
function DevelopSession.selectPhoto(payload)
    if payload.in_develop ~= true then return Catalog.selectPhoto(payload) end
    return Catalog.exclusive("select_photo", function()
        local catalog = LrApplication.activeCatalog()
        local photo, d = Photos.find(catalog, payload.uuid, payload.expect)
        if not photo then return nil, d end
        local notDevelop = Develop.toDevelop()
        if notDevelop then return nil, notDevelop end
        local selected, switched = selectAlone(catalog, photo)
        if selected then selectAgain(catalog, photo, { photo }, switched) end
        if selected and isSelected(catalog, photo, { photo }) then return d end
        return nil, { code = "select_failed", recoverable = true, message = "Lightroom did not open the photo in Develop, not from its own folder either" }
    end)
end

-- Ends Develop's tracking state, so a change made through LrDevelopController becomes one History step now
-- ("Causes Develop module to exit its tracking state immediately, creating a single history state" [handle:
-- API Reference\modules\LrDevelopController.html stopTracking, SDK 6.0]); upstream calls it after Auto and Reset
-- [upstream claim: DevelopSession.flushPendingEdits, which passes isLocalParam true]. Auto and Reset call it with
-- isLocalParam nil, as they change global settings [inference]; MaskControl.lua with true, after a mask's curves or swatches.
function DevelopSession.flush(isLocalParam)
    LrTasks.pcall(LrDevelopController.stopTracking, isLocalParam)
end

return DevelopSession
