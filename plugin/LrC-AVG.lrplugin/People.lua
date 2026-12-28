-- Bridge commands find_people and remove_people (GitHub issue #373): the Remove tool's Distracting People, found and removed.
--   find_people { photo_uuid }: opens that part of the Remove tool on the photo open in Develop, has Lightroom look for people,
--     and leaves it open, so that the user sees what Lightroom marked. Nothing else is written.
--   remove_people { photo_uuid, snapshot_name }: finds them again, then has them removed; the tool from before is put back.
-- detectDistractingPeople gives nothing back and says nothing when it is done: on a photo without people it changed nothing
-- in 20 s [handle: docs\reports\phase11\PARITY-PROBES\p12-people.json, on PR #442, Lightroom 16.1]. So each wait has an
-- end, and whether something was removed is read from the stored settings. Both calls and "distractingPeopleRemoval" are from
-- 14.5 [handle: API Reference 16.1, modules\LrDevelopController.html]. On a photo with people all of this is [unverified].

local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Log = require 'Log'
local Needs = require 'Needs'
local Photos = require 'Photos'

local People = {}

-- FIND: how long people are looked for; HOLD: settings that changed must hold still this long, four times as long without
-- Lightroom's callback; NOBODY: the wait for a first sign of the removal, which asks Adobe's servers; REMOVE: all of it
-- [inference: the figures]. TOOL: as in Spots.lua.
local FIND_SECONDS, HOLD_SECONDS, NOBODY_SECONDS, REMOVE_SECONDS, TOOL_SECONDS = 20, 3, 60, 150, 5
local REMOVE_TOOL, FEATURE = "dust", "distractingPeopleRemoval"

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

function People.find(payload)
    local present, unavailable = available()
    if not present then return nil, unavailable end
    local catalog, photo, uuid, err = Develop.writeTarget(payload)
    if err then return nil, err end
    local missing = Photos.missing(catalog, photo)
    if missing then return nil, missing end
    if catalog:getTargetPhoto() ~= photo then return nil, { code = "target_changed", recoverable = true, message = "the photo is not the one open in Develop" } end
    local changed
    local ok, why = LrTasks.pcall(function()
        changed = find(function()
            if catalog:getTargetPhoto() ~= photo then error("another photo became active in Develop", 0) end
        end, function() return Develop.readSettings(catalog, photo) end)
    end)
    Log.info(string.format("find_people: %s %s", uuid, ok and tostring(changed) or tostring(why)))
    return { uuid = uuid, open = ok, changed = changed == true, error = not ok and tostring(why) or nil }
end

function People.remove(payload)
    local present, unavailable = available()
    if not present then return nil, unavailable end
    local answered
    local result, err = DevelopTools.controller("remove_people", payload, "the removal", function() end, function(guard, read)
        guard()
        local tool = LrDevelopController.getSelectedTool()
        local ok, why = LrTasks.pcall(function()
            find(guard, read)
            guard()
            local was, started = read(), LrDate.currentTime()
            local last, since = was, started
            LrDevelopController.applyRemovalOnDetectedDistractingPeople(function() answered = true end)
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
        local back, reason = LrTasks.pcall(function()
            guard() -- another photo's tool is not ours to change
            LrDevelopController.goToRemove(nil, "manualRemove") -- else the next Remove opens at this part [inference]
            LrDevelopController.selectTool(tool)
            if not waitTool(tool) then error("it stays on " .. tostring(LrDevelopController.getSelectedTool()), 0) end
        end)
        if not back then Log.info("remove_people: the Develop tool from before was not put back: " .. tostring(reason)) end
        if not ok then error(why, 0) end
    end)
    if result then result.answered = answered == true end
    return result, err
end

return People
