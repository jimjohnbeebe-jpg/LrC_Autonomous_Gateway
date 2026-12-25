-- Bridge command edit_point_colors (issue #309): one change to the photo's own Point Color swatches (Color Mixer > Point
-- Color), with the calls lr_edit_mask uses on a mask (MaskSwatches.lua) and isForMasking false. Upstream's
-- edit_point_colors [upstream claim: Automaat/lightroom-mcp c1cda03, HandlerMaskPointColors.lua].
--   { photo_uuid, snapshot_name, swatches = { param, action, index?, swatch?, max, count } }
-- `count`: the swatches the engine read in the stored settings; another count now means the photo changed, or that the
-- controller and the stored settings disagree, so an index could name another swatch, and nothing is written. The engine
-- compares the stored settings after it (engine\src\params\develop-panels.ts). In Lightroom [unverified].

local LrDevelopController = import 'LrDevelopController'

local DevelopTools = require 'DevelopTools'
local MaskSwatches = require 'MaskSwatches'
local Needs = require 'Needs'

local PointColors = {}

function PointColors.edit(payload)
    local op = payload.swatches
    if type(op) ~= "table" or type(op.param) ~= "string" then
        return nil, { code = "bad_request", recoverable = false, message = "swatches must name param and action" }
    end
    local present, unavailable = Needs.check("Point Color", "13.2", "LrDevelopController.", LrDevelopController, { "getSelectedPointColorSwatchIndex", "selectPointColorSwatch", "addPointColorSwatch", "updateSelectedPointColorSwatch", "deletePointColorSwatch" })
    if not present then return nil, unavailable end
    return DevelopTools.controller("edit_point_colors", payload, "Point Color", function()
        local n = #MaskSwatches.readList(op.param)
        if n ~= op.count then return "Lightroom shows " .. n .. " Point Color swatches in Develop, not the " .. tostring(op.count) .. " in the photo's settings" end
    end, function(guard)
        MaskSwatches.edit(op, MaskSwatches.readList(op.param), guard, false)
    end)
end

return PointColors
