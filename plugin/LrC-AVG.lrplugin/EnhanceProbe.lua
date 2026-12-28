-- A SPIKE (GitHub issues #355, #356), used only by `npm run ai-panels:probe` (engine\src\devtools\ai-panels-probe-cli.ts),
-- on photos that check imported into the checks catalog. No tool calls it. It makes at most one LrDevelopController call
-- of the Enhance or Reflection Removal panel and answers what both panels say right after it; the harness asks again, with no `act`, until
-- nothing changes any more.
--
-- enhance_probe { photo_uuid, act = { call, name?, value?, amount?, quality? } }, the photo being the one active in Develop
-- (select_photo in_develop puts it there); `call`:
--   "enhance"             setEnhance(name, value, amount), name "denoise" | "rawDetails" | "superRes"
--   "reflection"          toggleReflectionRemoval(amount, quality, callback)
--   "reflection_amount"   changeReflectionRemovalAmount(amount)
--   "reflection_quality"  changeReflectionRemovalQuality(quality, callback)
-- [handle: API Reference 16.1, modules\LrDevelopController.html:2179, 2683, 758, 781].
-- Answer: { uuid, call_ms?, error?, callback_ms?, enhance?, reflection? }: how long the call held this task, what it raised,
-- how long after the last call its callback ran (absent until it has), and each panel's plain fields. No snapshot and no
-- AI-lock check (Pending.lua): the photos are the harness's own copies, and a refusal by Lightroom is a result.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local Log = require 'Log'
local Needs = require 'Needs'
local Photos = require 'Photos'

local EnhanceProbe = {}

local NAMES = { denoise = true, rawDetails = true, superRes = true }

-- The last call with a callback: { at, callback_ms }.
local last = {}

local acts = {
    enhance = function(a) LrDevelopController.setEnhance(a.name, a.value, a.amount) end,
    reflection = function(a, done) LrDevelopController.toggleReflectionRemoval(a.amount, a.quality, done) end,
    reflection_amount = function(a) LrDevelopController.changeReflectionRemovalAmount(a.amount) end,
    reflection_quality = function(a, done) LrDevelopController.changeReflectionRemovalQuality(a.quality, done) end,
}

local function fail(code, message)
    return nil, { code = code, message = message, recoverable = false }
end

-- The plain fields of a panel's state, or nil when it cannot be read.
local function plain(read)
    local ok, state = LrTasks.pcall(read)
    if not ok or type(state) ~= "table" then return nil end
    local out = {}
    for k, v in pairs(state) do
        local t = type(v)
        if t == "boolean" or t == "number" or t == "string" then out[tostring(k)] = v end
    end
    return out
end

function EnhanceProbe.run(payload)
    local act = payload.act
    if act ~= nil and (type(act) ~= "table" or not acts[act.call]) then return fail("bad_request", "act.call must be one of the four calls") end
    if act and act.call == "enhance" and (not NAMES[act.name] or type(act.value) ~= "boolean") then
        return fail("bad_request", "enhance needs name (denoise, rawDetails, superRes) and value (true or false)")
    end
    local present, unavailable = Needs.check("The Enhance and Reflection Removal probe", "15.3", "LrDevelopController.", LrDevelopController, { "setEnhance", "getEnhancePanelState", "getReflectionRemovalPanelState", "toggleReflectionRemoval", "changeReflectionRemovalAmount", "changeReflectionRemovalQuality" })
    if not present then return nil, unavailable end
    local catalog = LrApplication.activeCatalog()
    local photo, found = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, found end
    if catalog:getTargetPhoto() ~= photo then return fail("target_mismatch", "the photo is not the active one in Lightroom; nothing was called") end
    local out = { uuid = found.uuid }
    if act then
        local mine = { at = LrDate.currentTime() }
        last = mine
        local ok, err = LrTasks.pcall(acts[act.call], act, function() mine.callback_ms = (LrDate.currentTime() - mine.at) * 1000 end)
        out.call_ms = (LrDate.currentTime() - mine.at) * 1000
        if not ok then out.error = tostring(err) end
        Log.info(string.format("enhance_probe: %s %s, %.0f ms %s", act.call, tostring(act.name or ""), out.call_ms, out.error or ""))
    end
    out.callback_ms = last.callback_ms
    out.enhance, out.reflection = plain(LrDevelopController.getEnhancePanelState), plain(LrDevelopController.getReflectionRemovalPanelState)
    return out
end

return EnhanceProbe
