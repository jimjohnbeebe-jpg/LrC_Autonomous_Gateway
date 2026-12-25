-- Bridge command get_develop_range (issue #309): Lightroom's own range and value of Develop sliders on one photo,
-- read through LrDevelopController on the photo active in Develop, then the view put back (DevelopSession.withPhoto).
-- A rewrite of upstream's get_develop_range [upstream claim: Automaat/lightroom-mcp c1cda03, plugin\
-- LightroomMCP.lrplugin\HandlerDevelopRange.lua]. The parameter names to try come from the engine
-- (engine\src\params\develop-range.ts), so no name is written here (rule 03). getRange and getValue are SDK 6.0
-- [handle: API Reference\modules\LrDevelopController.html]. Changes nothing. What Lightroom answers is [unverified].

local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local Needs = require 'Needs'
local Photos = require 'Photos'

local DevelopRange = {}

local SETTLE_SECONDS = 0.5

local function finite(v)
    return type(v) == "number" and v == v and math.abs(v) < math.huge
end

-- { min, max, value }, or nil plus why. An unknown name is answered -100..100 with a nil value [upstream claim:
-- HandlerDevelopRange.lua, LrC 16.0.1], so a nil value is never a range.
local function read(parameter)
    local ok, low, high = LrTasks.pcall(LrDevelopController.getRange, parameter)
    if not ok then return nil, tostring(low) end
    local okValue, value = LrTasks.pcall(LrDevelopController.getValue, parameter)
    if not okValue then return nil, tostring(value) end
    if not finite(value) then return nil, "Lightroom has no value for " .. parameter .. " on this photo" end
    if not finite(low) or not finite(high) or low > high then return nil, "Lightroom reports no range for " .. parameter end
    return { parameter = parameter, min = low, max = high, value = value }
end

-- The first candidate name Lightroom has a value for.
local function readAny(candidates)
    local why
    for _, parameter in ipairs(candidates) do
        local entry, err = read(parameter)
        if entry then return entry end
        why = why or err
    end
    return { error = why }
end

local function valid(params)
    if type(params) ~= "table" or #params == 0 then return false end
    for _, p in ipairs(params) do
        if type(p) ~= "table" or type(p.name) ~= "string" or type(p.candidates) ~= "table" or #p.candidates == 0 then return false end
    end
    return true
end

-- get_develop_range { photo_uuid, params = { { name, candidates }, ... } } -> { uuid, ranges = { { name, parameter,
-- min, max, value } or { name, error }, ... } }.
function DevelopRange.get(payload)
    if not valid(payload.params) then
        return nil, { code = "bad_request", message = "params must list { name, candidates }", recoverable = false }
    end
    local present, unavailable = Needs.check("Reading slider ranges", "6.0", "LrDevelopController.", LrDevelopController, { "getRange", "getValue" })
    if not present then return nil, unavailable end
    local catalog, photo, uuid, err = Develop.target(payload)
    if err then return nil, err end
    local missing = Photos.missing(catalog, photo)
    if missing then return nil, missing end
    local ranges = {}
    local result, busy = DevelopSession.withPhoto("get_develop_range", catalog, photo, function()
        LrTasks.sleep(SETTLE_SECONDS)
        for _, p in ipairs(payload.params) do
            if catalog:getTargetPhoto() ~= photo then return { status = "failed", reason = "another photo became active in Develop" } end
            local entry = readAny(p.candidates)
            entry.name = p.name
            ranges[#ranges + 1] = entry
        end
        return { status = "read" }
    end)
    if not result then return nil, busy end
    if result.status ~= "read" then return nil, { code = "not_in_develop", message = tostring(result.reason), recoverable = true } end
    return { uuid = uuid, ranges = ranges }
end

return DevelopRange
