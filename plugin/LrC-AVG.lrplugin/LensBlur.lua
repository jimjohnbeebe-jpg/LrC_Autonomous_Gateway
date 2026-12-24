-- Bridge command set_lens_blur (issue #309): Develop's Lens Blur on one photo, through LrDevelopController. Rewritten from
-- upstream's set_lens_blur [upstream claim: Automaat/lightroom-mcp c1cda03, plugin\LightroomMCP.lrplugin\HandlerLensBlur.lua].
--   { photo_uuid, snapshot_name, writes = { { param, value } }, bokeh?, off? = { param, value },
--     stored? = { key, fields, focal? = { field, near, far } } }
-- The engine builds the writes, in order, with every name and value (engine\src\params\develop-panels.ts, rule 03), "on"
-- first; here each is set and read back through the controller, then the bokeh style, then `off`. Lightroom may compute a
-- depth map when Lens Blur turns on, so the first write gets ON_SECONDS [upstream claim: HandlerLensBlur.lua write]. The
-- answer adds bokeh_before and bokeh, getSelectedLensBlurBokeh around the change; the stored settings (read_back) are
-- compared in the engine. Lightroom may store a change well after the controller shows it, so the settings are read
-- until they hold `stored`, ON_SECONDS at most [upstream claim: HandlerLensBlur.lua write, which ends tracking and waits
-- for the stored value]. setLensBlurBokeh and getSelectedLensBlurBokeh are "First supported in version 13.3" [handle:
-- API Reference\modules\LrDevelopController.html]. What any of it does in Lightroom is [unverified].

local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local MaskSwatches = require 'MaskSwatches'
local Needs = require 'Needs'

local LensBlur = {}

-- 20 s is upstream's wait for Active [upstream claim: HandlerLensBlur.lua write]; the rest share REST_SECONDS, so that a
-- photo stays inside the engine's 90 s [inference: the figure].
local ON_SECONDS, REST_SECONDS, TOLERANCE = 20, 20, 0.001

-- The middle two of a focus range's four numbers, near and far [upstream claim: HandlerLensBlur.lua focalRange].
local function nearFar(v)
    if type(v) ~= "string" then return nil end
    local near, far = v:match("^%s*%S+%s+(%S+)%s+(%S+)%s+%S+%s*$")
    return tonumber(near), tonumber(far)
end

local function sameRange(v, near, far)
    local n, f = nearFar(v)
    return n ~= nil and f ~= nil and MaskSwatches.holds({ n, f }, { near, far }, TOLERANCE)
end

-- Sets `param` and waits until it reads back as written; a focus range by its near and far, since Lightroom may write
-- the other two numbers another way [inference].
local function put(param, value, seconds, guard)
    guard()
    LrDevelopController.setValue(param, value)
    local now
    local held = DevelopSession.waitFor(function()
        guard()
        now = LrDevelopController.getValue(param)
        if type(value) == "string" then return sameRange(now, nearFar(value)) end
        return MaskSwatches.holds(now, value, TOLERANCE)
    end, seconds)
    if not held then error("Lightroom did not take " .. param .. " = " .. tostring(value) .. " (it reads " .. tostring(now) .. ")", 0) end
end

local function putAll(payload, guard)
    local deadline
    local function left() return math.max(1, (deadline or 0) - LrDate.currentTime()) end
    for i, w in ipairs(payload.writes) do
        put(w.param, w.value, i == 1 and ON_SECONDS or left(), guard)
        if i == 1 then deadline = LrDate.currentTime() + REST_SECONDS end
    end
    if payload.bokeh then
        guard()
        LrDevelopController.setLensBlurBokeh(payload.bokeh)
        local now
        if not DevelopSession.waitFor(function()
            guard()
            now = LrDevelopController.getSelectedLensBlurBokeh()
            return now == payload.bokeh
        end, left()) then error("Lightroom did not take the bokeh " .. payload.bokeh .. " (it reads " .. tostring(now) .. ")", 0) end
    end
    if payload.off then put(payload.off.param, payload.off.value, REST_SECONDS / 2, guard) end
end

-- Ends tracking, then waits for the stored settings; what they hold at the end is the engine's to judge.
local function awaitStored(stored, guard, read)
    DevelopSession.flush()
    DevelopSession.waitFor(function()
        guard()
        local now = read()[stored.key]
        local f = stored.focal
        return MaskSwatches.holds(now, stored.fields, TOLERANCE) and (not f or sameRange(now[f.field], f.near, f.far))
    end, ON_SECONDS)
end

local function bokehNow()
    local ok, v = LrTasks.pcall(LrDevelopController.getSelectedLensBlurBokeh)
    return ok and type(v) == "string" and v or nil
end

function LensBlur.set(payload)
    if type(payload.writes) ~= "table" or (#payload.writes == 0 and type(payload.off) ~= "table") then
        return nil, { code = "bad_request", recoverable = false, message = "writes must name at least one setting" }
    end
    local present, unavailable = Needs.check("Lens Blur", "13.3", "LrDevelopController.", LrDevelopController, { "getSelectedLensBlurBokeh", "setLensBlurBokeh" })
    if not present then return nil, unavailable end
    local before, after
    local result, err = DevelopTools.controller("set_lens_blur", payload, "Lens Blur", function() before = bokehNow() end, function(guard, read)
        putAll(payload, guard)
        if payload.stored then awaitStored(payload.stored, guard, read) end
        after = bokehNow()
    end)
    if result then result.bokeh_before, result.bokeh = before, after end
    return result, err
end

return LensBlur
