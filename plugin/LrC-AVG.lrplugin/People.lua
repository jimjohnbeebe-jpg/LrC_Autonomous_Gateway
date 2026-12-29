-- Bridge command remove_people { photo_uuid, snapshot_name } (GitHub issue #373): the Remove tool's Distracting People. It opens
-- that part, has Lightroom find the people, has them removed, closes the part again, and waits until Lightroom answers
-- promptly. All in one command, so that no other command runs while the part is open: a first version left it open for the
-- user to look at, the next export gave no answer in 60 s, and a later check froze Lightroom [reported by the parity lead
-- thread from run-2026-12-28T16-36-36-441Z, Lightroom 16.1; that the open part was the cause is an inference].
-- The answer adds `answered` (Lightroom's callback ran), `closed` (the part was left) and `calm` (Lightroom answers
-- promptly again); without the last two the engine renders nothing.
-- detectDistractingPeople gives nothing back and says nothing when it is done: on a photo without people it changed nothing
-- in 20 s [handle: docs\reports\phase11\PARITY-PROBES\p12-people.json, on PR #442, Lightroom 16.1]. So each wait has an
-- end, and whether something was removed is read from the stored settings. Both calls and "distractingPeopleRemoval" are from
-- 14.5 [handle: API Reference 16.1, modules\LrDevelopController.html]. On a photo with strangers it worked three times of three
-- [handle: docs\reports\phase11\PEOPLE-373.md "Run 5"].

-- With nobody found, the removal raises "No distracting people spots are present for removal." [reported by the parity lead
-- thread, 2026-12-28, Lightroom 16.1, commit faf14ee]. That is an answer, not a failure: `nobody`. In a Lightroom of another
-- language the words are likely others [inference]; the error then counts as failed, with the words as its reason.

local LrApplicationView = import 'LrApplicationView'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Log = require 'Log'
local Needs = require 'Needs'

local People = {}

-- FIND: how long people are looked for; HOLD: settings that changed must hold still this long, four times as long without
-- Lightroom's callback; NOBODY: the wait for a first sign of the removal, which asks Adobe's servers; REMOVE: all of it
-- [inference: the figures]. TOOL: as in Spots.lua. CALM: this long without a pause of more than STALL between two looks at the
-- clock 0.1 s apart, waited for at most CALM_MOST [inference: the figures].
local FIND_SECONDS, HOLD_SECONDS, NOBODY_SECONDS, REMOVE_SECONDS, TOOL_SECONDS = 20, 3, 60, 150, 5
local CALM_SECONDS, STALL_SECONDS, CALM_MOST_SECONDS = 5, 0.5, 60
local REMOVE_TOOL, REST_TOOL, FEATURE = "dust", "loupe", "distractingPeopleRemoval"

local NOBODY = "no distracting people"

local function available()
    return Needs.check("Distracting people removal", "14.5", "LrDevelopController.", LrDevelopController, { "detectDistractingPeople", "applyRemovalOnDetectedDistractingPeople" })
end

local function waitTool(tool)
    return DevelopSession.waitFor(function() return LrDevelopController.getSelectedTool() == tool end, TOOL_SECONDS)
end

-- Opens the part and has Lightroom look; returns whether the stored settings changed meanwhile.
local function find(guard, read)
    guard()
    LrDevelopController.goToRemove(nil, FEATURE)
    if not waitTool(REMOVE_TOOL) then error("Lightroom did not open the Remove tool", 0) end
    guard()
    local was = read()
    local last, since = was, LrDate.currentTime()
    LrDevelopController.detectDistractingPeople()
    DevelopSession.waitFor(function()
        guard()
        local now = read()
        if not DevelopTools.same(now, last) then last, since = now, LrDate.currentTime() end
        return not DevelopTools.same(last, was) and LrDate.currentTime() - since >= HOLD_SECONDS
    end, FIND_SECONDS)
    return not DevelopTools.same(last, was)
end

-- Leaves the part, whatever happened and whichever photo is active by now: it must not stay open. No tool of Develop edits by
-- being closed. Another module has no Remove tool open.
local function close()
    if LrApplicationView.getCurrentModuleName() ~= "develop" then return true end
    LrTasks.pcall(function() LrDevelopController.goToRemove(nil, "manualRemove") end) -- else the next Remove opens at this part [inference]
    local ok, why = LrTasks.pcall(function()
        LrDevelopController.selectTool(REST_TOOL)
        if not waitTool(REST_TOOL) then error("it stays on " .. tostring(LrDevelopController.getSelectedTool()), 0) end
    end)
    if not ok then Log.warn("remove_people: the Remove tool was not closed: " .. tostring(why)) end
    return ok
end

local function calm()
    local started = LrDate.currentTime()
    local last, since = started, started
    while last - started < CALM_MOST_SECONDS do
        LrTasks.sleep(0.1)
        local t = LrDate.currentTime()
        if t - last > STALL_SECONDS then since = t end
        last = t
        if t - since >= CALM_SECONDS then return true end
    end
    Log.warn("remove_people: Lightroom does not answer promptly after the removal")
    return false
end

function People.remove(payload)
    local present, unavailable = available()
    if not present then return nil, unavailable end
    local answered, closed, quiet, nobody
    local result, err = DevelopTools.controller("remove_people", payload, "the removal", function() end, function(guard, read)
        guard()
        local tool = LrDevelopController.getSelectedTool()
        local ok, why = LrTasks.pcall(function()
            find(guard, read)
            guard()
            local was, started = read(), LrDate.currentTime()
            local last, since = was, started
            local taken, refusal = LrTasks.pcall(LrDevelopController.applyRemovalOnDetectedDistractingPeople, function() answered = true end)
            if not taken then
                nobody = tostring(refusal):lower():find(NOBODY, 1, true) ~= nil
                if nobody then return end
                error(refusal, 0)
            end
            DevelopSession.waitFor(function()
                guard()
                local now = read()
                if not DevelopTools.same(now, last) then last, since = now, LrDate.currentTime() end
                local t = LrDate.currentTime()
                if answered then return t - since >= HOLD_SECONDS end
                if not DevelopTools.same(last, was) then return t - since >= 4 * HOLD_SECONDS end
                return t - started >= NOBODY_SECONDS
            end, REMOVE_SECONDS)
        end)
        closed = close()
        quiet = closed and calm()
        if quiet and tool ~= REST_TOOL then
            LrTasks.pcall(function() guard(); LrDevelopController.selectTool(tool) end) -- another photo's tool is not ours to change
        end
        if not ok then error(why, 0) end
    end)
    if result then
        result.answered, result.nobody = answered == true, nobody == true
        -- Never opened when nothing was tried (skipped, or no snapshot).
        result.closed, result.calm = closed ~= false, closed == nil or quiet == true
    end
    return result, err
end

return People
