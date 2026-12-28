-- One photo at a time in Develop, then Lightroom's view put back (issue #214). LrDevelopController acts on the
-- photo active in Develop only ("Must be called while the Develop module is active" [handle: API Reference\modules\
-- LrDevelopController.html, every function used here, SDK 15.2]), one call at a time. Extracted from Denoise.lua
-- (issue #190), whose shape upstream's DevelopSession.withPhoto/run also has [upstream claim: Automaat/lightroom-mcp
-- 1040453, plugin\LightroomMCP.lrplugin\DevelopSession.lua]. withPhoto, under the selection lock (Catalog.exclusive):
--   1. notes the module, the sources and the selection;
--   2. switches to Develop (Develop.toDevelop; not when `develop` is false) and selects the photo alone, through
--      its own folder, then All Photographs, when it is outside the current source;
--   3. runs `fn(owns)` and returns its result table;
--   4. puts back the module, the sources and the selection, whatever happened, and says so in selection_restored; and
--      the user's Library filter, which a switch of source turns off (ViewFilter.lua), in filter_restored.
-- hold_view and release_view (issue #324) put one capture and one put-back around several commands: see holdView.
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
local ViewFilter = require 'ViewFilter'
local Wait = require 'Wait'

local DevelopSession = {}

-- Upstream's waits [upstream claim: DevelopSession.lua SELECT_TIMEOUT_SECONDS, QUICK_SELECT_SECONDS (4a32e33)]: 3 s in the current source, then 10 s in each source switched to.
local SELECT_SECONDS, QUICK_SECONDS = 10, 3
-- The put-back of a selection: again each second until it held 0.5 s, 5 s at most [inference: the figures].
local HOLD_SECONDS, AGAIN_SECONDS, RESTORE_SECONDS = 0.5, 1, 5
-- Bounds on the whole wait for the selection of one photo and for the put-back, stalls included (Wait.lua) [inference: the figures].
local SELECT_CAP, RESTORE_CAP = 50, 45
-- A held view no command used for this long is put back without the engine, which may have stopped [inference: the figure].
local HOLD_IDLE_SECONDS = 120

DevelopSession.waitFor = Wait.waitFor

-- The module, the sources, the Library filter and the selection, and their put-back (Remove.lua puts back only the surviving photos).
function DevelopSession.captureView(catalog)
    local active = catalog:getTargetPhoto()
    local okSources, sources = LrTasks.pcall(function() return catalog:getActiveSources() end)
    return { module = LrApplicationView.getCurrentModuleName(), sources = okSources and sources or nil, active = active, selection = active and catalog:getTargetPhotos() or nil,
        filter = (ViewFilter.read(catalog)) }
end

local function activeId(catalog)
    local photo = catalog:getTargetPhoto()
    return photo and photo.localIdentifier or nil
end

-- For the log.
local function uuidOf(catalog, photo)
    if not photo then return "none" end
    local uuid
    catalog:withReadAccessDo(function() local _; _, uuid = LrTasks.pcall(photo.getRawMetadata, photo, "uuid") end)
    return tostring(uuid)
end

-- `active` nil: nothing is selected.
local function isSelected(catalog, active, selection)
    local now = catalog:getTargetPhoto()
    if not active then return now == nil end
    if not now or now.localIdentifier ~= active.localIdentifier then return false end
    local selected, want = catalog:getTargetPhotos() or {}, {}
    if #selected ~= #selection then return false end
    for _, p in ipairs(selection) do want[p.localIdentifier] = true end
    for _, p in ipairs(selected) do if not want[p.localIdentifier] then return false end end
    return true
end

-- One selection does not always hold: after a removal in the photos' own folder the read-back 0.7 s later was another
-- photo [handle: docs\reports\phase11\DEVELOP-CATALOG-D123\run3\, LrC 16.1]. Returns whether it held; stops when the
-- selection lock is lost (`owns`), as the selection is then another command's.
local function selectAgain(catalog, active, selection, owns)
    local t0, left = LrDate.currentTime(), Wait.timer(RESTORE_SECONDS, RESTORE_CAP)
    while left() and (not owns or owns()) do
        if active then
            LrTasks.pcall(function() catalog:setSelectedPhotos(active, selection) end)
        else
            LrTasks.pcall(LrSelection.selectNone)
        end
        local since
        local held = DevelopSession.waitFor(function()
            if not isSelected(catalog, active, selection) then since = nil; return false end
            since = since or LrDate.currentTime()
            return LrDate.currentTime() - since >= HOLD_SECONDS
        end, AGAIN_SECONDS, RESTORE_CAP - (LrDate.currentTime() - t0))
        if held then return true end
    end
    Log.warn(string.format("restore: the selection from before did not hold (wanted photo %s, active photo %s)", uuidOf(catalog, active), uuidOf(catalog, catalog:getTargetPhoto())))
    return false
end

-- The selection last, so that what is checked is what the user is left with. Returns whether it held; then, only when the source
-- was switched with a Library filter on, whether that is on again, and Lightroom's error text. It waits for the filter
-- only then, so once for a batch (releaseView).
function DevelopSession.restoreView(catalog, view, switchedSource, owns)
    if switchedSource and view.sources then LrTasks.pcall(function() catalog:setActiveSources(view.sources) end) end
    if view.module and view.module ~= LrApplicationView.getCurrentModuleName() then
        LrTasks.pcall(LrApplicationView.switchToModule, view.module)
    end
    local filterBack, why
    if switchedSource and view.sources and ViewFilter.isOn(view.filter) then
        filterBack, why = ViewFilter.putBack(catalog, view.filter)
        if not filterBack then Log.warn("restore: the Library filter from before is not on again: " .. (why or "it did not stay")) end
    end
    return selectAgain(catalog, view.active, view.selection or { view.active }, owns), filterBack, why
end

-- `kept`: the user's view while it is not put back: { view, switched, hold, left }. It stays after a put-back that failed, so
-- the next command does not take the photo Lightroom ended on for the user's; `left` is that photo's id, and when
-- another one is active by then the user has moved on, and the view is captured anew.
-- `hold`: the engine's batch (holdView), whose commands share one capture and one put-back.
local kept, hold

-- The view to put back, captured now unless one is kept. Under the selection lock, before anything is moved.
function DevelopSession.keepView(catalog)
    local same = kept and ((hold and kept.hold == hold) or kept.left == activeId(catalog))
    if not same then kept = { view = DevelopSession.captureView(catalog) } end
    kept.hold = hold
    return kept
end

function DevelopSession.dropView() kept = nil end

-- The user's view while a batch has Lightroom elsewhere, else nil.
Catalog.heldView = function() return hold and kept and kept.hold == hold and kept.view or nil end

-- Puts the kept view back; returns whether the selection held, and whether the filter is on again (restoreView).
function DevelopSession.putBack(catalog, owns)
    local mine = kept
    local held, filterBack = false, nil
    if owns() then held, filterBack = DevelopSession.restoreView(catalog, mine.view, mine.switched, owns) end
    if held then
        if kept == mine then kept = nil end
    else
        mine.hold, mine.left = nil, activeId(catalog)
    end
    return held, filterBack
end

-- Ends `mine`, unless that is done; `idle`: only when no command used it for HOLD_IDLE_SECONDS.
local function release(mine, idle)
    return Catalog.exclusive("release_view", function(owns)
        if idle and LrDate.currentTime() - mine.touched <= HOLD_IDLE_SECONDS then return {} end
        if hold == mine then
            local moved = kept and kept.hold == mine
            hold = nil
            if moved then mine.restored, mine.filterBack = DevelopSession.putBack(LrApplication.activeCatalog(), owns) end
        end
        return { selection_restored = mine.restored, filter_restored = mine.filterBack }
    end)
end

-- hold_view { hold_id }: from here on withPhoto keeps the view its first command found and puts nothing back, until
-- release_view { hold_id } does it once and answers { selection_restored, filter_restored }, without the fields when no command moved
-- Lightroom. A photo the user selects in between is not kept. When the engine never releases it, a task does; when a
-- new engine holds the view before that, the new hold takes the old one's over, unless the user has moved on.
function DevelopSession.holdView(payload)
    if type(payload.hold_id) ~= "string" or payload.hold_id == "" then return nil, { code = "bad_request", message = "hold_id must be a non-empty string", recoverable = false } end
    local mine = { id = payload.hold_id, touched = LrDate.currentTime() }
    if hold and kept and kept.hold == hold and (kept.left == nil or kept.left == activeId(LrApplication.activeCatalog())) then kept.hold = mine end
    hold = mine
    LrTasks.startAsyncTask(function()
        while hold == mine do
            LrTasks.sleep(1)
            if hold == mine and (mine.ending or LrDate.currentTime() - mine.touched > HOLD_IDLE_SECONDS) then
                Log.info("release_view: without the engine")
                release(mine, not mine.ending)
            end
        end
    end)
    return { held = true }
end

function DevelopSession.releaseView(payload)
    local mine = hold
    if not mine or mine.id ~= payload.hold_id then return nil, { code = "unknown_hold", message = "no view is held under this hold_id", recoverable = false } end
    local result, busy = release(mine)
    mine.ending = true -- busy: the task above puts the view back once the lock is free
    return result, busy
end

-- Select `photo` alone, again each second until it sticks (Lightroom drops a selection made while it is
-- still switching [upstream claim: Automaat PR #288]). In the current source, then in the photo's own folder, and only
-- then in All Photographs, which loads slowly on a large catalog [handle: Remove.lua selectExactly, a 21.9 s stall].
-- Returns ok, switchedSource.
local function selectAlone(catalog, photo)
    local t0 = LrDate.currentTime()
    local function tryFor(seconds)
        local cap = math.min(seconds + Wait.STALL_ALLOWANCE, SELECT_CAP - (LrDate.currentTime() - t0))
        return DevelopSession.waitFor(function() return Catalog.selectOnly(catalog, photo) end, seconds, cap)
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
-- Returns fn's result table, or nil plus the lock's busy error. selection_restored in the result: whether the selection from
-- before held again; not there while the view is held, when release_view says it.
function DevelopSession.withPhoto(name, catalog, photo, fn, develop)
    return Catalog.exclusive(name, function(owns)
        if hold then hold.touched = LrDate.currentTime() end
        local view = DevelopSession.keepView(catalog)
        local ok, result = LrTasks.pcall(function()
            if develop ~= false then
                local notDevelop = Develop.toDevelop()
                if notDevelop then return { status = "failed", reason = notDevelop.message } end
            end
            local selected, switched = selectAlone(catalog, photo)
            view.switched = view.switched or switched
            if not selected then return { status = "skipped", reason = "Lightroom did not select the photo" .. (develop ~= false and " in Develop" or "") } end
            return fn(owns)
        end)
        local restored, filterBack
        if hold and view.hold == hold then
            hold.touched, view.left = LrDate.currentTime(), activeId(catalog)
        else
            restored, filterBack = DevelopSession.putBack(catalog, owns)
        end
        if not ok then error(result, 0) end
        result.selection_restored, result.filter_restored = restored, filterBack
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
        if selected and switched then selectAgain(catalog, photo, { photo }) end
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
