-- Bridge command set_enhance (GitHub issue #422): Raw Details or Super Resolution (Develop's Detail panel) on one photo.
--   { photo_uuid, snapshot_name, option = "raw_details" | "super_resolution", active }
-- through LrDevelopController.setEnhance(name, value), first in 15.3 [handle: API Reference 16.1, modules\
-- LrDevelopController.html:2179]. What they did on Lightroom 16.1 [handle: docs\reports\phase11\AI-PANELS-356.md run 1]:
--   * Raw Details went on in 3.7 s, Super Resolution in 14.9 s; the stored settings changed each time.
--   * Super Resolution and Denoise exclude each other: Lightroom raises "Currently unavailable when Denoise is selected."
--     So it is asked first, and such a photo is skipped with `conflict` = "denoise" before a snapshot is taken.
--   * Denoise on top of Raw Details takes its place, and gives it back when it goes off. So with Denoise on, Raw Details is
--     left as it is, the same way.
--   * On a JPEG Raw Details is not offered.
-- The answer adds before and after: what the panel says is on. The engine judges `after` and the stored settings
-- (engine\src\mcp\tools-enhance.ts). The panel's fields rawDetailsState, superResState and denoiseState are seen in the
-- same run; rawDetailsEnabled and superResEnabled are [inference] from denoiseEnabled (Denoise.lua), so only a plain false
-- counts as "not offered", and otherwise Lightroom's own refusal is the answer.

local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Needs = require 'Needs'

local Enhance = {}

-- PANEL as in Denoise.lua; HOLD: right after a switch the panel may still describe the photo before. CHANGE: four times
-- what Super Resolution took, STORED as in Reflection.lua [inference: the figures].
local PANEL_SECONDS, HOLD_SECONDS, CHANGE_SECONDS, STORED_SECONDS = 8, 2, 60, 30
local OPTIONS = {
    raw_details = { sdk = "rawDetails", state = "rawDetailsState", offered = "rawDetailsEnabled", label = "Raw Details" },
    super_resolution = { sdk = "superRes", state = "superResState", offered = "superResEnabled", label = "Super Resolution" },
}

-- What the panel says, or nil and why it cannot be read.
local function state()
    local ok, p = LrTasks.pcall(LrDevelopController.getEnhancePanelState)
    if not ok then return nil, tostring(p) end
    if type(p) ~= "table" then return nil, "it gave " .. type(p) end
    return { raw_details = p.rawDetailsState == true, super_resolution = p.superResState == true, denoise = p.denoiseState == true,
        offered = { raw_details = p.rawDetailsEnabled, super_resolution = p.superResEnabled } }
end

local function on(now)
    return { raw_details = now.raw_details, super_resolution = now.super_resolution, denoise = now.denoise }
end

-- The panel once it held still for HOLD_SECONDS, or as it is after PANEL_SECONDS.
local function settled(guard)
    local last, since, why
    DevelopSession.waitFor(function()
        guard()
        local now
        now, why = state()
        if not now or not last or not DevelopTools.same(now, last) then last, since = now, LrDate.currentTime() end
        return last ~= nil and LrDate.currentTime() - since >= HOLD_SECONDS
    end, PANEL_SECONDS)
    return last, why
end

local function blocked(option, active, now)
    if now.denoise and option == "super_resolution" and active then
        return "Denoise is on, and Lightroom does not allow Super Resolution together with it: the user chooses one"
    end
    if now.denoise and option == "raw_details" then return "Denoise is on and takes the place of Raw Details" end
    if active and now.offered[option] == false then return "Lightroom does not offer " .. OPTIONS[option].label .. " for this photo" end
end

function Enhance.set(payload)
    local option, active = payload.option, payload.active
    local what = OPTIONS[option]
    if not what or type(active) ~= "boolean" then
        return nil, { code = "bad_request", recoverable = false, message = "option must be raw_details or super_resolution, and active true or false" }
    end
    local present, unavailable = Needs.check("Raw Details and Super Resolution", "15.3", "LrDevelopController.", LrDevelopController, { "setEnhance", "getEnhancePanelState" })
    if not present then return nil, unavailable end
    local before, after, conflict
    local result, err = DevelopTools.controller("set_enhance", payload, what.label, function(guard)
        local why
        before, why = settled(guard)
        if not before then return "Develop did not give the state of its Detail panel (" .. tostring(why) .. ")" end
        after = before
        if before[option] == active and not (before.denoise and option == "raw_details") then return nil, true end
        local refused = blocked(option, active, before)
        conflict = refused and before.denoise and "denoise" or nil
        return refused
    end, function(guard, read)
        guard()
        local was = read()
        LrDevelopController.setEnhance(what.sdk, active)
        local shown = DevelopSession.waitFor(function()
            guard()
            local now = state()
            after = now or after
            return now ~= nil and now[option] == active
        end, CHANGE_SECONDS)
        if not shown then error("the Detail panel did not show " .. what.label .. (active and " on" or " off"), 0) end
        DevelopSession.flush()
        DevelopSession.waitFor(function() guard(); return not DevelopTools.same(was, read()) end, STORED_SECONDS)
        after = state() or after
    end)
    if result then result.before, result.after, result.conflict = before and on(before), after and on(after), conflict end
    return result, err
end

return Enhance
