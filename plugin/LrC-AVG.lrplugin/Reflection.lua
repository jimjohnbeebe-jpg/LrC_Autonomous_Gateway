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
-- same page:758, 781, 1195, 2683].
-- With the panel closed, on Lightroom 16.1, its state could not be read, the toggle and the quality changed the picture
-- and an amount of 40 changed nothing [handle: docs\reports\phase11\AI-PANELS-356.md "Observed"]. So the Remove tool's
-- Reflection Removal part is opened for the reads and the change, then the tool from before put back; and what the panel
-- says counts only when the stored settings agree: a filter "Reflections" in FilterList, its amount a fraction in
-- BlendParams [upstream claim: fadedDexofan/lightroom-agent 4c0906b (MIT), spots\HandlerRemovePanel.lua and CLAUDE.md, on
-- 16.0.1; the filter's name and form also seen here: same report]. goToRemove is older, 14.1 (Spots.lua). With the panel open the
-- tool set on, amount, quality and off as asked on 16.1 [handle: the same report, run 2].

local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Log = require 'Log'
local Needs = require 'Needs'

local Reflection = {}

-- PANEL and HOLD: right after a switch the panel may still describe the photo before; TOOL: the tool switch; CHANGE: one
-- change, of which "on" took 17.6 s [upstream claim: lightroom-agent, as above: 12, 4, 5 and 40 s]. STORED [inference].
-- BEST: "best" on a JPEG was not there after 40 s, when "preview" and "standard" on it took calls of 37 and 43 s [handle:
-- docs\reports\phase11\QA-1.11.0.md, Gemini's problem photos run]; that it only needs longer is [inference], as is the figure.
local PANEL_SECONDS, HOLD_SECONDS, TOOL_SECONDS, CHANGE_SECONDS, STORED_SECONDS, BEST_SECONDS = 12, 4, 5, 40, 30, 120
-- What getSelectedTool calls the Remove tool, as in Spots.lua, and the part of it to open [handle: API Reference 16.1,
-- modules\LrDevelopController.html goToRemove, whichFeature].
local REMOVE_TOOL, FEATURE = "dust", "reflectionRemoval"
local QUALITIES = { preview = true, standard = true, best = true }

-- Whether the stored settings hold Reflection Removal, and how large its amount is when that can be read. Without its sign:
-- -50 is stored as 0.5 as well, with the filter's two images the other way round [handle: GitHub issue #424, results of
-- 2026-12-29, Lightroom 16.1]. The panel has the sign.
local function stored(settings)
    local list = type(settings) == "table" and settings.FilterList
    for _, f in ipairs(type(list) == "table" and type(list.Filters) == "table" and list.Filters or {}) do
        if type(f) == "table" and f.Name == "Reflections" then
            local image = type(f.Images) == "table" and f.Images[1]
            local blend = type(image) == "table" and type(image.BlendParams) == "table" and image.BlendParams[1]
            local n, d = tostring(blend):match("^(%-?%d+)/(%d+)$")
            return true, n and tonumber(d) > 0 and math.floor(100 * math.abs(tonumber(n)) / tonumber(d) + 0.5) or nil
        end
    end
    return false
end

-- The panel's plain fields with what is stored, or nil and why the panel cannot be read.
local function state(read)
    local ok, p = LrTasks.pcall(LrDevelopController.getReflectionRemovalPanelState)
    if not ok then return nil, tostring(p) end
    if type(p) ~= "table" then return nil, "it gave " .. type(p) end
    local has, amount = stored(read())
    local quality = type(p.quality) == "string" and p.quality:lower() or nil
    return { on = p.checkboxState == true, amount = p.amount, quality = quality, enabled = p.enabled, supported = p.isSupported, stored = has, stored_amount = amount }
end

-- Whether the panel and the stored settings are both as asked; an amount or quality left out counts as met. The sign of an
-- amount is the panel's word (stored).
local function met(now, ask)
    if not now or now.on ~= ask.active or now.stored ~= ask.active then return false end
    if not ask.active then return true end
    if ask.amount and (now.amount ~= ask.amount or now.stored_amount ~= math.abs(ask.amount)) then return false end
    return ask.quality == nil or now.quality == ask.quality
end

-- The state once the photo is supported, panel and settings agree and it holds still, or as it is after PANEL_SECONDS;
-- and why, when it cannot be read.
local function settled(guard, read)
    local last, since, why
    DevelopSession.waitFor(function()
        guard()
        local now
        now, why = state(read)
        if not now or not last or not DevelopTools.same(now, last) then last, since = now, LrDate.currentTime() end
        return last ~= nil and last.supported == true and last.on == last.stored and LrDate.currentTime() - since >= HOLD_SECONDS
    end, PANEL_SECONDS)
    return last, why
end

-- What the answer says of a state: on a photo without it the panel shows the amount and quality of the photo treated last
-- [handle: GitHub issue #424, results of 2026-12-29], so they are left out.
local function told(now)
    if not now or now.on then return now end
    return { on = now.on, stored = now.stored, enabled = now.enabled, supported = now.supported }
end

local function waitTool(tool)
    return DevelopSession.waitFor(function() return LrDevelopController.getSelectedTool() == tool end, TOOL_SECONDS)
end

-- Opens the Remove tool at Reflection Removal, runs body, then the tool from before, also after an error.
local function inPanel(guard, body)
    guard()
    local tool = LrDevelopController.getSelectedTool()
    local ok, err = LrTasks.pcall(function()
        LrDevelopController.goToRemove(nil, FEATURE)
        if not waitTool(REMOVE_TOOL) then error("Lightroom did not open the Remove tool", 0) end
        body()
    end)
    if tool ~= REMOVE_TOOL then
        local back, why = LrTasks.pcall(function()
            guard() -- another photo's tool is not ours to change
            LrDevelopController.selectTool(tool)
            if not waitTool(tool) then error("it stays on " .. tostring(LrDevelopController.getSelectedTool()), 0) end
        end)
        if not back then Log.info("set_reflection_removal: the Develop tool from before was not put back: " .. tostring(why)) end
    end
    if not ok then error(err, 0) end
end

-- What was there when a change was given up, for the error.
local function shows(now)
    if not now then return "its panel could not be read" end
    return string.format("its panel shows %s, amount %s, quality %s; the stored settings %s", now.on and "on" or "off", tostring(now.amount), tostring(now.quality),
        now.stored and "hold it, amount " .. tostring(now.stored_amount) or "do not hold it")
end

-- One toggle, or the amount and then the quality, each waited for: Lightroom may drop one sent while it still computes.
local function change(before, ask, guard, read)
    local function make(what, wanted, call)
        guard()
        call()
        local now
        local seconds = wanted.quality == "best" and BEST_SECONDS or CHANGE_SECONDS
        local held = DevelopSession.waitFor(function() guard(); now = state(read); return met(now, wanted) end, seconds)
        if not held then error("Lightroom did not take " .. what .. " in " .. seconds .. " s (" .. shows(now) .. ")", 0) end
    end
    if before.on ~= ask.active then
        return make("Reflection Removal " .. (ask.active and "on" or "off"), ask, function()
            LrDevelopController.toggleReflectionRemoval(ask.active and ask.amount or before.amount, ask.active and ask.quality or before.quality)
        end)
    end
    if ask.amount and not met(before, { active = true, amount = ask.amount }) then
        make("the amount", { active = true, amount = ask.amount }, function() LrDevelopController.changeReflectionRemovalAmount(ask.amount) end)
    end
    if ask.quality and before.quality ~= ask.quality then
        make("the quality", ask, function() LrDevelopController.changeReflectionRemovalQuality(ask.quality) end)
    end
end

local function bad(p)
    if type(p.active) ~= "boolean" then return "active must be true or false" end
    if not p.active and (p.amount ~= nil or p.quality ~= nil) then return "amount and quality only go with active = true" end
    local a = p.amount
    if a ~= nil and (type(a) ~= "number" or a ~= math.floor(a) or a < -100 or a > 100) then return "amount must be a whole number from -100 to 100" end
    if p.quality ~= nil and not QUALITIES[p.quality] then return "quality must be preview, standard or best" end
end

function Reflection.set(payload)
    local wrong = bad(payload)
    if wrong then return nil, { code = "bad_request", recoverable = false, message = wrong } end
    local present, unavailable = Needs.check("Reflection removal", "14.5", "LrDevelopController.", LrDevelopController, { "getReflectionRemovalPanelState", "toggleReflectionRemoval", "changeReflectionRemovalAmount", "changeReflectionRemovalQuality" })
    if not present then return nil, unavailable end
    local ask = { active = payload.active, amount = payload.amount, quality = payload.quality }
    local before, after
    local result, err = DevelopTools.controller("set_reflection_removal", payload, "Reflection removal", function(guard, read)
        local why
        inPanel(guard, function() before, why = settled(guard, read) end)
        if not before then return "Develop did not give the state of its Reflection Removal panel (" .. tostring(why) .. ")" end
        if before.supported ~= true then return "Lightroom says Reflection Removal is not supported for this photo" end
        if before.on ~= before.stored then return "the Reflection Removal panel and the photo's stored settings do not agree" end
        if ask.active and not before.on then ask.amount, ask.quality = ask.amount or 100, ask.quality or "preview" end
        if met(before, ask) then
            after = before
            return nil, true
        end
    end, function(guard, read)
        inPanel(guard, function()
            local now = settled(guard, read) -- read again: the only call is a toggle
            if not now or now.on ~= before.on or now.stored ~= before.stored then error("Reflection Removal changed while the snapshot was taken", 0) end
            local was = read()
            change(now, ask, guard, read)
            DevelopSession.flush()
            DevelopSession.waitFor(function() guard(); return not DevelopTools.same(was, read()) end, STORED_SECONDS)
            after = state(read) -- what it shows once the change is stored
        end)
    end)
    if result then result.before, result.after = told(before), told(after) end
    return result, err
end

return Reflection
