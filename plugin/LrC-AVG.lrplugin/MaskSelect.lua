-- Which mask is selected in Develop, for mask_controller (MaskControl.lua, GitHub issue #217): moved out of that
-- file for issue #349 (module size, rule 01). Selecting a mask and opening Masking are as upstream does them
-- [upstream claim: Automaat/lightroom-mcp MaskSelection.lua].

local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'

-- Upstream's waits [upstream claim: MaskSelection.lua].
local LIST_SECONDS, SELECT_SECONDS, RESELECT_SECONDS, SELECTED_SETTLE = 5, 8, 1, 0.3

local function fail(code, message)
    return nil, { code = code, message = message, recoverable = false }
end

local function selectedMask()
    local ok, id = LrTasks.pcall(LrDevelopController.getSelectedMask)
    if ok and type(id) == "string" and id ~= "" then return id end
    return nil
end

-- true when getAllMasks lists `id` (each entry's ID is the table's CorrectionID [handle: MaskProbe.lua header]).
local function listed(id)
    local ok, masks = LrTasks.pcall(LrDevelopController.getAllMasks)
    if not ok or type(masks) ~= "table" then return false end
    for _, m in ipairs(masks) do
        if type(m) == "table" and m.ID == id then return true end
    end
    return false
end

-- Selects mask `id` (again each RESELECT_SECONDS until it reads selected); whether it did.
local function selectMask(id)
    local last = -math.huge
    return DevelopSession.waitFor(function()
        if selectedMask() == id then return true end
        if LrDate.currentTime() - last >= RESELECT_SECONDS then
            LrTasks.pcall(LrDevelopController.selectMask, id)
            last = LrDate.currentTime()
        end
        return false
    end, SELECT_SECONDS)
end

-- Catalog.exclusive holds off this plugin's other commands, not a click in Lightroom, which can change the photo or the
-- selected mask at any time, and setValue and the swatch calls act on the selected mask [inference: they take no mask
-- argument, LrDevelopController.html] (Greptile on PR #248). Run before each write and each read that confirms one:
-- raises when another photo is selected, selects mask `id` again when another mask is.
local function guardOf(uuid, id)
    return function()
        local _, _, _, err = Develop.target({ target_uuid = uuid })
        if err then error("the photo selected in Lightroom changed while writing: " .. tostring(err.message), 0) end
        if selectedMask() == id then return end
        if not selectMask(id) then error("another mask became selected while writing, and Lightroom did not select mask " .. id .. " again", 0) end
        LrTasks.sleep(SELECTED_SETTLE)
    end
end

-- Opens Masking, selects mask `id` (again each RESELECT_SECONDS until it reads selected), runs body, then puts back
-- the mask and the tool that were selected. Returns body's results.
local function withMask(id, body)
    if not DevelopSession.waitFor(function() return listed(id) end, LIST_SECONDS) then
        return fail("mask_not_found", "Lightroom's Develop module lists no mask with id " .. id .. " on this photo; call lr_list_masks for the current ids")
    end
    local okTool, tool = LrTasks.pcall(LrDevelopController.getSelectedTool)
    if not (okTool and tool == "masking") then LrTasks.pcall(LrDevelopController.goToMasking) end
    local previous = selectedMask()
    local selected = selectMask(id)
    local ok, result, err
    if selected then
        LrTasks.sleep(SELECTED_SETTLE)
        ok, result, err = LrTasks.pcall(body)
    else
        ok, result, err = true, fail("write_not_taken", "Lightroom did not select mask " .. id .. " in Develop; nothing was written")
    end
    if previous and previous ~= id then LrTasks.pcall(LrDevelopController.selectMask, previous) end
    if okTool and type(tool) == "string" and tool ~= "masking" then LrTasks.pcall(LrDevelopController.selectTool, tool) end
    if not ok then error(result, 0) end
    return result, err
end

return { guardOf = guardOf, withMask = withMask }
