-- Bridge command mask_controller (GitHub issue #217 row 3 and Point Color): one mask's local curves, color grading and Point Color
-- swatches through LrDevelopController, on the photo open in Develop. Jim's masks:parity run showed neither goes
-- through the mask table: a Point Color swatch written there read back as written but Lightroom did not show it, and
-- a curve dragged by hand changed no curve field in the table [handle: %TEMP%\LrC-AVG\masks-verify\
-- mask_verify_2026-10-28T11-59-26-227Z.json steps point_color (Jim: n) and curve_capture (only CorrectionActive)].
-- Rewritten from upstream's set_mask_curves and edit_mask_point_colors [upstream claim: Automaat/lightroom-mcp 581ad7c
-- (#328), MaskSelection.lua, HandlerMaskCurves.lua, HandlerMaskPointColors.lua at 1040453]. A thin adapter: the
-- parameter names, the swatch fields, the curve points and the limits come from the engine (engine\src\params\
-- mask-controller.ts, rule 03); this file compares whatever it is sent.
--
-- mask_controller { target_uuid, mask_id, curves?, values?, swatches?, read? }:
--   curves   = { { param, points }, ... }: setValue(param, points) for each curve that differs, confirmed by getValue
--              (twice tried), every curve written put back when one fails;
--   values   = { [param] = number, ... } (issue #349, color grading): written and put back as curves are, each
--              confirmed within VALUE_TOLERANCE; one whose value before does not read as a number is refused first
--              (feature_unavailable: the parameters are new in Lightroom Classic 16 [handle: docs\reports\phase11\
--              SDK16-BASELINE.md]; what an older one answers is [unverified]); `written` names each one written;
--   swatches = { param, action = "add" | "update" | "delete" | "clear" | "set", index?, swatch?, list?, max? }: one
--              change through the *PointColorSwatch calls with isForMasking true, confirmed by getValue(param); "set"
--              (the engine's undo) clears the swatches and adds `list` back;
--   read     = { param, ... }: values to read too;
--   expect   = { [param] = value }: the engine's undo sends what the pass left; a value that reads otherwise now was
--              changed in Lightroom since, and the undo would erase that change: refused, nothing written (write_not_taken),
--              as the mask-table undo does (engine\src\session\masks.ts maskPass, fingerprint check).
--   Answers { uuid, mask_id, before, after (getValue of every param named, before and after), written, index?,
--   settled, ms }. `settled`: the photo's settings changed within SETTLE_SECONDS of the writes (upstream waits for the
--   stored mask to change before it answers [upstream claim: MaskSettle.lua]; whether Lightroom stores a local curve in
--   getDevelopSettings() at all is [unverified]).
-- Refused before anything is written: Lightroom not in Develop (not_in_develop), a selected photo that is not
-- target_uuid's (target_mismatch, Develop.target) or whose AI mask still computes (Pending.lua), no such mask
-- (mask_not_found), a curve whose value before does not read (feature_unavailable: it could not be put back), and a
-- Lightroom without the Point Color calls (Needs.check, SDK 13.2 [handle: D:\Developer\
-- LightRoom Classic Dev Kit\API Reference\modules\LrDevelopController.html, addPointColorSwatch and the four calls
-- beside it, "First supported in version 13.2"]). The mask calls are SDK 11.0 and getValue/setValue 6.0 (same page),
-- below LrSdkMinimumVersion 13.0 (Needs.lua). The reference documents setValue's value as a number; a curve as a flat
-- table of input/output pairs is [upstream claim: MaskCurves.lua], and the local_* names are on the same page
-- ("Localized Adjustments", Version 5 and 6). Selecting a mask and opening Masking are as upstream does them
-- (MaskSelect.lua); the selected mask and tool are put back after.

local LrApplicationView = import 'LrApplicationView'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local Catalog = require 'Catalog'
local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Locks = require 'Locks'
local Log = require 'Log'
local MaskSelect = require 'MaskSelect'
local MaskSwatches = require 'MaskSwatches'
local Needs = require 'Needs'

local copy, holds = MaskSwatches.copy, MaskSwatches.holds
local guardOf, withMask = MaskSelect.guardOf, MaskSelect.withMask

local MaskControl = {}

-- Upstream's waits and tolerances [upstream claim: HandlerMaskCurves.lua, MaskCurves.lua, MaskSettle.lua];
-- SETTLE_SECONDS is [inference] (upstream: 8), and VALUE_TOLERANCE, under half a whole step, is [inference] too.
local CONFIRM_SECONDS, ATTEMPTS, PERSIST_SECONDS, SETTLE_SECONDS = 3, 2, 0.5, 5
local CURVE_TOLERANCE, VALUE_TOLERANCE = 1, 0.5
local REFUSED = MaskSwatches.REFUSED

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- A curve (a list) or a plain value read back as wanted.
local function same(actual, wanted)
    if type(wanted) == "table" then return type(actual) == "table" and #actual == #wanted and holds(actual, wanted, CURVE_TOLERANCE) end
    return type(actual) == "number" and math.abs(actual - wanted) <= VALUE_TOLERANCE
end

local function getValue(param)
    local ok, v = LrTasks.pcall(LrDevelopController.getValue, param)
    if ok then return v end
    return nil
end

local function writeValue(param, value, guard)
    for _ = 1, ATTEMPTS do
        guard()
        local ok, err = LrTasks.pcall(LrDevelopController.setValue, param, copy(value))
        if not ok then error("Lightroom refused " .. param .. ": " .. tostring(err), 0) end
        if DevelopSession.waitFor(function() return same(getValue(param), value) end, CONFIRM_SECONDS) then return true end
    end
    return false
end

-- The parameters the payload names, each a local_* name (no global setting goes through here), or nil plus why not.
local function paramsOf(payload)
    local out, seen = {}, {}
    local function add(p)
        if type(p) ~= "string" or not p:match("^local_%w+$") then return "every param must be a local_* name, got " .. tostring(p) end
        if not seen[p] then seen[p], out[#out + 1] = true, p end
    end
    for _, c in ipairs(type(payload.curves) == "table" and payload.curves or {}) do
        if type(c) ~= "table" or type(c.points) ~= "table" then return nil, "each curve needs param and points" end
        local why = add(c.param)
        if why then return nil, why end
    end
    if payload.values ~= nil then
        if type(payload.values) ~= "table" then return nil, "values must be an object" end
        for p, v in pairs(payload.values) do
            if type(v) ~= "number" or v ~= v or math.abs(v) == math.huge then return nil, "every value must be a finite number" end
            local why = add(p)
            if why then return nil, why end
        end
    end
    if payload.swatches ~= nil then
        if type(payload.swatches) ~= "table" then return nil, "swatches must be an object" end
        local why = add(payload.swatches.param)
        if why then return nil, why end
    end
    for _, p in ipairs(type(payload.read) == "table" and payload.read or {}) do
        local why = add(p)
        if why then return nil, why end
    end
    if #out == 0 then return nil, "name at least one curve, value, swatches or read" end
    return out
end

local function valuesOf(params)
    local out = {}
    for _, p in ipairs(params) do out[p] = getValue(p) end
    return out
end

-- The curves and values to write, in one list: curves first, then the values by name.
local function writesOf(payload)
    local out, names = {}, {}
    for _, c in ipairs(type(payload.curves) == "table" and payload.curves or {}) do
        out[#out + 1] = { param = c.param, value = c.points, what = c.param .. " curve" }
    end
    local values = type(payload.values) == "table" and payload.values or {}
    for p in pairs(values) do names[#names + 1] = p end
    table.sort(names)
    for _, p in ipairs(names) do out[#out + 1] = { param = p, value = values[p], what = p } end
    return out
end

-- The writes on the selected mask, each confirmed; on a failure every write put back, then the error.
local function apply(payload, params, catalog, photo, uuid)
    local t0 = LrDate.currentTime()
    local mask = payload.mask_id
    local guard = guardOf(uuid, mask)
    -- Before each new write also the lock (issue #403); not before this command puts its own writes back, nor for an undo.
    local function writeGuard()
        guard()
        local late = payload.put_back ~= true and Locks.late(catalog, { photo })
        if late then error(late.message, 0) end
    end
    local onTarget, off = LrTasks.pcall(guard) -- the sleep in withMask left time for a click
    if not onTarget then return fail("write_not_taken", tostring(off) .. "; nothing was written") end
    local before = valuesOf(params)
    local settingsBefore = Develop.readSettings(catalog, photo)
    local curves = type(payload.curves) == "table" and payload.curves or {}
    local written, swatched, index, swatchesBack = {}, false, nil, false
    local writes = writesOf(payload)
    -- A curve whose value before does not read could not be put back: refused before anything is written, as upstream
    -- does [upstream claim: HandlerMaskCurves.lua applyToSelectedMask, "cannot be read ... nothing was written"].
    for _, c in ipairs(curves) do
        if type(before[c.param]) ~= "table" then
            return fail("feature_unavailable", "Lightroom gives no " .. c.param .. " for mask " .. mask .. ", so it could not be put back; nothing was written", true)
        end
    end
    for p in pairs(type(payload.values) == "table" and payload.values or {}) do
        if type(before[p]) ~= "number" then
            return fail("feature_unavailable", "Lightroom gives no " .. p .. " for mask " .. mask .. " (color grading in a mask needs Lightroom Classic 16 or later); nothing was written")
        end
    end
    for p, v in pairs(type(payload.expect) == "table" and payload.expect or {}) do
        if not MaskSwatches.same(before[p], v) then
            return fail("write_not_taken", p .. " of mask " .. mask .. " changed in Lightroom after the pass wrote it, so the undo would erase that change; nothing was written")
        end
    end
    local ok, why = LrTasks.pcall(function()
        for _, w in ipairs(writes) do
            if not same(before[w.param], w.value) then
                written[#written + 1] = w.param -- first, so a half-taken write is put back too
                if not writeValue(w.param, w.value, writeGuard) then error("Lightroom did not keep the " .. w.what, 0) end
            end
        end
        local op = payload.swatches
        if op then
            local list = type(before[op.param]) == "table" and before[op.param] or {}
            swatched = true -- first: a call that fails after it changed the list (a "set" that cleared it) is put back too
            index = MaskSwatches.edit(op, list, writeGuard)
            written[#written + 1] = op.param
        end
        if #written == 0 then return end
        DevelopSession.flush(true)
        LrTasks.sleep(PERSIST_SECONDS)
        guard()
        for _, w in ipairs(writes) do
            if not same(getValue(w.param), w.value) then error("Lightroom did not keep the " .. w.what, 0) end
        end
    end)
    if not ok then
        why = tostring(why)
        -- Put back only on this photo with this mask selected again (guard), never onto a mask the user clicked.
        local onMask = LrTasks.pcall(guard)
        for i = onMask and #written or 0, 1, -1 do
            local p = written[i]
            if before[p] ~= nil and (not payload.swatches or p ~= payload.swatches.param) then
                LrTasks.pcall(function() guard(); LrDevelopController.setValue(p, copy(before[p])) end)
            end
        end
        if swatched and onMask then
            local param = payload.swatches.param
            local list = type(before[param]) == "table" and before[param] or {}
            LrTasks.pcall(function()
                local now = MaskSwatches.readList(param)
                if MaskSwatches.same(now, list) then return end
                swatchesBack = true
                MaskSwatches.edit({ param = param, action = "set", list = list }, now, guard)
            end)
        end
        Log.warn("mask_controller: " .. uuid .. " " .. mask .. ": " .. why)
        local back = #written == 0 and not swatchesBack and "; nothing was written" or onMask and "; what was written was put back" or "; Lightroom shows another photo or mask, so what was written was NOT put back"
        if why:sub(1, #REFUSED) == REFUSED then return fail("invalid_arguments", why:sub(#REFUSED + 1) .. back) end
        return fail("write_not_taken", why .. back)
    end
    local settled = #written > 0 and DevelopSession.waitFor(function()
        return not DevelopTools.same(settingsBefore, Develop.readSettings(catalog, photo))
    end, SETTLE_SECONDS)
    Log.info(string.format("mask_controller: %s %s, %d written", uuid, mask, #written))
    LrTasks.pcall(guard) -- `after` reads the selected mask
    return { uuid = uuid, mask_id = mask, before = before, after = valuesOf(params), written = written, index = index,
        settled = settled == true, ms = math.floor((LrDate.currentTime() - t0) * 1000) }
end

function MaskControl.run(payload)
    if type(payload.target_uuid) ~= "string" or payload.target_uuid == "" then return fail("bad_request", "target_uuid must name the photo open in Develop") end
    if type(payload.mask_id) ~= "string" or payload.mask_id == "" then return fail("bad_request", "mask_id must name the mask") end
    local params, problem = paramsOf(payload)
    if not params then return fail("bad_request", problem) end
    if payload.swatches then
        local present, unavailable = Needs.check("Mask Point Color", "13.2", "LrDevelopController.", LrDevelopController, { "getSelectedPointColorSwatchIndex", "selectPointColorSwatch", "addPointColorSwatch", "updateSelectedPointColorSwatch", "deletePointColorSwatch" })
        if not present then return nil, unavailable end
    end
    local okModule, module = LrTasks.pcall(LrApplicationView.getCurrentModuleName)
    if not (okModule and module == "develop") then
        return fail("not_in_develop", "Mask curves and Point Color work on the photo open in Lightroom's Develop module, and Lightroom shows " .. tostring(module) .. ": press D in Lightroom, then try again", true)
    end
    -- Under the selection lock, so no other command changes the selection between this check and the writes (a virtual
    -- copy starts with its master's masks, ids included [inference: LR_SDK_NOTES "Recorded in Phase 4", each copy
    -- started with the master's develop settings, 0 differing], so getAllMasks alone would not catch the switch).
    return Catalog.exclusive("mask_controller", function()
        local catalog, photo, uuid, err = Develop.writeTarget({ target_uuid = payload.target_uuid })
        if err then return nil, err end
        return withMask(payload.mask_id, function() return apply(payload, params, catalog, photo, uuid) end)
    end)
end

return MaskControl
