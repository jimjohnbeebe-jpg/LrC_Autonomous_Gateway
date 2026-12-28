-- Bridge command set_reflection_removal (GitHub issue #356): Develop's Reflection Removal on one photo,
-- through LrDevelopController.
--   { photo_uuid, snapshot_name, active, amount?, quality? }
-- The SDK has only a toggle of the Apply checkbox [handle: API Reference 16.1, modules\LrDevelopController.html:2683], so
-- the panel is read first and the toggle is called only when the checkbox is not as asked. amount -100 to 100 and quality
-- "preview", "standard" or "best" [handle: the same page:2691-2695]; left out, a photo it is turned on for gets Adobe's
-- defaults, 100 and "preview" [same handle], and one that has it already keeps its own.
-- A photo whose panel says isSupported is not true is skipped; one already as asked answers unchanged, without a snapshot.
-- `enabled` is only passed on: the reference does not say what it means [handle: the same page:1195].
-- The answer adds before and after, the panel's state around the change; the engine judges `after` and the stored
-- settings (engine\src\mcp\tools-develop-panels.ts). All four calls are "First supported in version 14.5" [handle: the
-- same page:758, 781, 1195, 2683]. What any of it does in Lightroom is [unverified] until `npm run ai-panels:probe`.

local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Needs = require 'Needs'

local Reflection = {}

-- PANEL and HOLD: right after a switch the panel may still describe the photo before [upstream claim: Automaat PR #288,
-- for the Enhance panel]. SHOWN and STORED: how long the panel, then the stored settings, may take [inference: all four].
local PANEL_SECONDS, HOLD_SECONDS, SHOWN_SECONDS, STORED_SECONDS = 8, 1, 20, 30
local QUALITIES = { preview = true, standard = true, best = true }

-- The panel's plain fields, or nil when it cannot be read.
local function panel()
    local ok, state = LrTasks.pcall(LrDevelopController.getReflectionRemovalPanelState)
    if not ok or type(state) ~= "table" then return nil end
    local quality = type(state.quality) == "string" and state.quality:lower() or nil
    return { on = state.checkboxState, amount = state.amount, quality = quality, enabled = state.enabled, supported = state.isSupported }
end

-- Whether `state` is as asked; an amount or quality left out counts as met.
local function met(state, ask)
    if not state or (state.on == true) ~= ask.active then return false end
    if not ask.active then return true end
    return (ask.amount == nil or state.amount == ask.amount) and (ask.quality == nil or state.quality == ask.quality)
end

-- The panel once it says the photo is supported and holds still, or as it is after PANEL_SECONDS.
local function settledPanel(guard)
    local last, since
    DevelopSession.waitFor(function()
        guard()
        local now = panel()
        if not now or not last or not DevelopTools.same(now, last) then last, since = now, LrDate.currentTime() end
        return last ~= nil and last.supported == true and LrDate.currentTime() - since >= HOLD_SECONDS
    end, PANEL_SECONDS)
    return last
end

local function change(before, ask, guard)
    guard()
    if (before.on == true) ~= ask.active then
        LrDevelopController.toggleReflectionRemoval(ask.active and ask.amount or before.amount, ask.active and ask.quality or before.quality)
        return
    end
    if ask.amount and before.amount ~= ask.amount then LrDevelopController.changeReflectionRemovalAmount(ask.amount) end
    guard()
    if ask.quality and before.quality ~= ask.quality then LrDevelopController.changeReflectionRemovalQuality(ask.quality) end
end

local function bad(p)
    if type(p.active) ~= "boolean" then return "active must be true or false" end
    if not p.active and (p.amount ~= nil or p.quality ~= nil) then return "amount and quality only go with active = true" end
    local a = p.amount
    if a ~= nil and (type(a) ~= "number" or a ~= math.floor(a) or a < -100 or a > 100) then return "amount must be a whole number from -100 to 100" end
    if p.quality ~= nil and not QUALITIES[p.quality] then return "quality must be preview, standard or best" end
end

function Reflection.set(payload)
    local why = bad(payload)
    if why then return nil, { code = "bad_request", recoverable = false, message = why } end
    local present, unavailable = Needs.check("Reflection removal", "14.5", "LrDevelopController.", LrDevelopController, { "getReflectionRemovalPanelState", "toggleReflectionRemoval", "changeReflectionRemovalAmount", "changeReflectionRemovalQuality" })
    if not present then return nil, unavailable end
    local ask = { active = payload.active, amount = payload.amount, quality = payload.quality }
    local before, after
    local result, err = DevelopTools.controller("set_reflection_removal", payload, "Reflection removal", function(guard)
        before = settledPanel(guard)
        if not before then return "Develop did not give the state of its Reflection Removal panel" end
        if before.supported ~= true then return "Lightroom says Reflection Removal is not supported for this photo" end
        if ask.active and before.on ~= true then ask.amount, ask.quality = ask.amount or 100, ask.quality or "preview" end
        if met(before, ask) then
            after = before
            return nil, true
        end
    end, function(guard, read)
        local was = read()
        change(before, ask, guard)
        local shown = DevelopSession.waitFor(function()
            guard()
            after = panel()
            return met(after, ask)
        end, SHOWN_SECONDS)
        if not shown then error("the Reflection Removal panel did not show the change", 0) end
        DevelopSession.flush()
        DevelopSession.waitFor(function() guard(); return not DevelopTools.same(was, read()) end, STORED_SECONDS)
        after = panel() -- what it shows once the change is stored
    end)
    if result then result.before, result.after = before, after end
    return result, err
end

return Reflection
