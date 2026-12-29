-- Bridge commands list_spots and edit_spot (issue #309): the Remove tool's spots through LrDevelopController. Rewritten from
-- upstream's list_spots, update_spot and delete_spot [upstream claim: Automaat/lightroom-mcp c1cda03,
-- plugin\LightroomMCP.lrplugin\HandlerSpots.lua].
--   list_spots { photo_uuid }: { uuid, spots }, getAllSpots as Lightroom gives it, with the photo active in Develop.
--   edit_spot { photo_uuid, snapshot_name, index, expect, set? }: with `set` (fields the engine names, rule 03) those
--     fields of spot `index`, else the spot deleted. `expect` is that spot as listed just before: another one at the
--     index means the spots changed since, and nothing is written. The answer adds `spots`, the list after.
--   act_on_spot { photo_uuid, snapshot_name, index, expect, act, snapshot_id? } (issue #372): one call on the spot, and
--     `acted`, whether the spot then read otherwise. A command of its own: edit_spot without `set` deletes, which is what a
--     plugin from before `act` would do with it.
--       { call = "move", side = "left" | "right", up_down = "up" | "down", x, y, source }: x and y units;
--       { call = "type", type, gen_ai }; { call = "next" }, { call = "previous" }, a generated spot's variation;
--       { call = "refresh" }, new variations. `seconds`: how long the change may take. With `snapshot_id` no snapshot is taken.
-- getAllSpots needs Develop only; selecting, reading, writing and deleting a spot need the Remove tool open [handle: API
-- Reference\modules\LrDevelopController.html, "First supported in version 14.1"], so it is opened and the tool, or the
-- spot, selected before is put back, also after an error. The Remove tool is "dust" to getSelectedTool and selectTool
-- [upstream claim: HandlerSpots.lua withSelected]. On Lightroom 16.1 moving a spot and its three types work;
-- one unit of a move is 1/2088 of the photo's width and about 1/1393 of its height, and the source stays where it is [handle:
-- docs\reports\phase11\SPOTS-372.md "Run 2", "Run 3"]. next, previous and refresh are [unverified].

local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Log = require 'Log'
local MaskSwatches = require 'MaskSwatches'
local Needs = require 'Needs'

local Spots = {}

-- The photo's load, the tool switch and a spot's change [upstream claim: HandlerSpots.lua, 5 s each; 0.5 s DevelopSession.lua].
local SETTLE_SECONDS, TOOL_SECONDS, CHANGE_SECONDS = 0.5, 5, 5
local REMOVE_TOOL, TOLERANCE = "dust", 0.000001

local function available()
    return Needs.check("The Remove tool's spots", "14.1", "LrDevelopController.", LrDevelopController, { "getAllSpots", "goToRemove", "getSelectedSpotIndex", "setSelectedSpotIndex", "getSelectedSpotParams", "setSelectedSpotParams", "deleteSelectedSpot", "moveSelectedSpot", "setSelectedSpotType", "gotoNextVariation", "gotoPreviousVariation", "refreshSelectedSpot" })
end

-- gotoNextVariation and gotoPreviousVariation take no feature name here: the spot selected in the Remove tool is meant, and
-- the name is from 14.5 [handle: API Reference 16.1, modules\LrDevelopController.html gotoNextVariation].
local ACTS = {
    move = function(a) LrDevelopController.moveSelectedSpot(a.side, a.up_down, a.x, a.y, a.source == true) end,
    type = function(a) LrDevelopController.setSelectedSpotType(a.type, a.gen_ai == true) end,
    next = function() LrDevelopController.gotoNextVariation() end,
    previous = function() LrDevelopController.gotoPreviousVariation() end,
    refresh = function() LrDevelopController.refreshSelectedSpot() end,
}

local function readSpots()
    local spots = LrDevelopController.getAllSpots()
    if type(spots) ~= "table" then error("Lightroom could not read the spots", 0) end
    return MaskSwatches.copy(spots)
end

local function isListed(spot, expect)
    return type(spot) == "table" and MaskSwatches.holds(spot, expect, TOLERANCE)
end

function Spots.list(payload)
    local present, unavailable = available()
    if not present then return nil, unavailable end
    local catalog, photo, uuid, err = Develop.target(payload)
    if err then return nil, err end
    local spots
    local result, busy = DevelopSession.withPhoto("list_spots", catalog, photo, function()
        LrTasks.sleep(SETTLE_SECONDS)
        if catalog:getTargetPhoto() ~= photo then return { reason = "another photo became active in Develop" } end
        spots = readSpots()
        return {}
    end)
    if not result then return nil, busy end
    if not spots then return nil, { code = "read_failed", recoverable = true, message = tostring(result.reason) } end
    return { uuid = uuid, spots = spots }
end

local function waitTool(tool)
    return DevelopSession.waitFor(function() return LrDevelopController.getSelectedTool() == tool end, TOOL_SECONDS)
end

-- Opens Remove, selects spot `index`, runs body; then the tool from before, or with Remove open before its spot (by its
-- new number after a deletion). `warn(text)` is told when that could not be put back.
local function withSpot(index, guard, warn, body)
    local tool = LrDevelopController.getSelectedTool()
    local previous = tool == REMOVE_TOOL and LrDevelopController.getSelectedSpotIndex() or nil
    local count = #readSpots()
    local ok, err = LrTasks.pcall(function()
        guard()
        if tool ~= REMOVE_TOOL then
            LrDevelopController.goToRemove()
            if not waitTool(REMOVE_TOOL) then error("Lightroom did not open the Remove tool", 0) end
        end
        guard()
        local selected, why = LrDevelopController.setSelectedSpotIndex(index)
        if selected ~= true or LrDevelopController.getSelectedSpotIndex() ~= index then
            error("Lightroom did not select spot " .. index .. ": " .. tostring(why or "no reason given"), 0)
        end
        body()
    end)
    local back, why = LrTasks.pcall(function()
        guard() -- another photo's tool or spot is not ours to change
        if tool ~= REMOVE_TOOL then
            LrDevelopController.selectTool(tool)
            if not waitTool(tool) then error("it stays on " .. tostring(LrDevelopController.getSelectedTool()), 0) end
        elseif type(previous) == "number" then
            local n = #readSpots()
            if n < count and previous >= index then previous = previous > index and previous - 1 or 0 end
            if previous >= 1 and previous <= n then LrDevelopController.setSelectedSpotIndex(previous) end
        end
    end)
    if not back then
        Log.info("edit_spot: the Develop tool from before was not put back: " .. tostring(why))
        warn("the Develop tool or spot selected before was not put back: " .. tostring(why))
    end
    if not ok then error(err, 0) end
end

local function edit(name, payload, act)
    local index, expect, set = payload.index, payload.expect, payload.set
    if type(index) ~= "number" or type(expect) ~= "table" or next(expect) == nil or (set ~= nil and type(set) ~= "table") then
        return nil, { code = "bad_request", recoverable = false, message = "index and expect must name a listed spot" }
    end
    local present, unavailable = available()
    if not present then return nil, unavailable end
    local after, warning, acted
    local function changed() -- reads the spots; a reason when spot `index` is not the one listed
        if not isListed(readSpots()[index], expect) then return "spot " .. index .. " is not the one listed (the spots changed since)" end
    end
    local result, err = DevelopTools.controller(name, payload, "the spot change", changed, function(guard)
        withSpot(index, guard, function(text) warning = text end, function()
            local why = changed()
            if why then error(why, 0) end
            local count = #readSpots()
            guard()
            if act then
                ACTS[act.call](act)
                acted = DevelopSession.waitFor(function()
                    guard()
                    after = readSpots()
                    return not isListed(after[index], expect)
                end, type(act.seconds) == "number" and act.seconds or CHANGE_SECONDS)
                return
            end
            if set then
                local params = MaskSwatches.copy(LrDevelopController.getSelectedSpotParams())
                if type(params) ~= "table" then error("Lightroom could not read spot " .. index, 0) end
                for k, v in pairs(set) do params[k] = v end
                LrDevelopController.setSelectedSpotParams(params)
            else
                LrDevelopController.deleteSelectedSpot()
            end
            local held = DevelopSession.waitFor(function()
                guard()
                after = readSpots()
                if set then return #after == count and MaskSwatches.holds(after[index], set, 0.001) end
                return #after == count - 1
            end, CHANGE_SECONDS)
            if not held then error("Lightroom did not " .. (set and "keep the change to" or "delete") .. " spot " .. index, 0) end
        end)
    end)
    if result then result.spots, result.warning, result.acted = after, warning, acted end
    return result, err
end

function Spots.edit(payload)
    if payload.act ~= nil then return nil, { code = "bad_request", recoverable = false, message = "act goes with act_on_spot" } end
    return edit("edit_spot", payload)
end

function Spots.act(payload)
    local act = payload.act
    if type(act) ~= "table" or not ACTS[act.call] or payload.set ~= nil then
        return nil, { code = "bad_request", recoverable = false, message = "no such act: " .. tostring(type(act) == "table" and act.call or act) }
    end
    return edit("act_on_spot", payload, act)
end

return Spots
