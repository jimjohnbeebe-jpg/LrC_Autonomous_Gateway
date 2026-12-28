-- get_catalog_info {} (GitHub issue #309): the open catalog's path, the platform, and which features that need a later
-- Lightroom Classic than LrSdkMinimumVersion (13.0) this one has. It reads no photo, so none need be selected. Upstream's
-- get_catalog_info [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin\LightroomMCP.lrplugin\HandlerCatalog.lua],
-- rewritten. The versions are in hello (Bridge.lua), so the engine adds them.
--   record_history (issue #362): whether the catalog records Develop History, absent when this Lightroom cannot say.
--   guard (issue #354): CatalogGuard.state(), whether this catalog may be changed.
--   { path, platform = "windows" | "macos" | "unknown", record_history, guard, features = { { feature, tools, available, reason } } }
-- Each Needs call below is the one the feature's own command makes, so the answer is that command's; the vitest
-- engine\tests\photos-lookup.test.ts keeps them equal to the table in sdk-version-gate.test.ts. One differs:
-- photo:updateAISettings can only be looked up on a photo, so its release is checked instead.

local LrApplication = import 'LrApplication'
local LrDevelopController = import 'LrDevelopController'
local LrSelection = import 'LrSelection'
local LrTasks = import 'LrTasks'

local CatalogGuard = require 'CatalogGuard'
local Needs = require 'Needs'
local Photos = require 'Photos'

local CatalogInfo = {}

local function platform()
    if WIN_ENV then return "windows" end
    if MAC_ENV then return "macos" end
    return "unknown"
end

local function features(catalog)
    local list = {}
    local function add(feature, tools, present, why)
        list[#list + 1] = { feature = feature, tools = tools, available = present == true, reason = why and why.message or nil }
    end
    add("Accessibility text", "lr_set_iptc alt_text and extended_description",
        Needs.release("Accessibility text", 13, 2))
    add("Mask Point Color", "lr_edit_mask point_colors",
        Needs.check("Mask Point Color", "13.2", "LrDevelopController.", LrDevelopController, { "getSelectedPointColorSwatchIndex", "selectPointColorSwatch", "addPointColorSwatch", "updateSelectedPointColorSwatch", "deletePointColorSwatch" }))
    add("Point Color", "lr_edit_point_colors",
        Needs.check("Point Color", "13.2", "LrDevelopController.", LrDevelopController, { "getSelectedPointColorSwatchIndex", "selectPointColorSwatch", "addPointColorSwatch", "updateSelectedPointColorSwatch", "deletePointColorSwatch" }))
    add("Lens Blur", "lr_set_lens_blur",
        Needs.check("Lens Blur", "13.3", "LrDevelopController.", LrDevelopController, { "getSelectedLensBlurBokeh", "setLensBlurBokeh" }))
    add("The Remove tool's spots", "lr_spots and lr_spot_variations",
        Needs.check("The Remove tool's spots", "14.1", "LrDevelopController.", LrDevelopController, { "getAllSpots", "goToRemove", "getSelectedSpotIndex", "setSelectedSpotIndex", "getSelectedSpotParams", "setSelectedSpotParams", "deleteSelectedSpot", "moveSelectedSpot", "setSelectedSpotType", "gotoNextVariation", "gotoPreviousVariation", "refreshSelectedSpot" }))
    add("Computing an AI mask", "lr_create_mask and lr_edit_mask, AI kinds",
        Needs.release("Computing an AI mask", 13, 3))
    add("Deleting empty masks", "lr_delete_empty_masks",
        Needs.check("Deleting empty masks", "14.0", "catalog:", catalog, { "deleteAllEmptyMasks" }))
    add("Removing photos from the catalog", "lr_remove_photos",
        Needs.check("Removing photos from the catalog", "14.3", "LrSelection.", LrSelection, { "removeFromCatalog" }))
    add("AI Denoise", "lr_apply_denoise",
        Needs.check("AI Denoise", "14.5", "LrDevelopController.", LrDevelopController, { "getEnhancePanelState", "setEnhance", "changeDenoiseAmount" }))
    add("Reflection removal", "lr_set_reflection_removal",
        Needs.check("Reflection removal", "14.5", "LrDevelopController.", LrDevelopController, { "getReflectionRemovalPanelState", "toggleReflectionRemoval", "changeReflectionRemovalAmount", "changeReflectionRemovalQuality" }))
    add("Distracting people removal", "lr_remove_people",
        Needs.check("Distracting people removal", "14.5", "LrDevelopController.", LrDevelopController, { "detectDistractingPeople", "applyRemovalOnDetectedDistractingPeople" }))
    add("Raw Details and Super Resolution", "lr_set_enhance",
        Needs.check("Raw Details and Super Resolution", "15.3", "LrDevelopController.", LrDevelopController, { "setEnhance", "getEnhancePanelState" }))
    return list
end

function CatalogInfo.get()
    local catalog = LrApplication.activeCatalog()
    local ok, path = LrTasks.pcall(function() return catalog:getPath() end)
    if not ok or type(path) ~= "string" or path == "" then
        return nil, { code = "read_failed", recoverable = true, message = "Lightroom gave no path for the open catalog" .. (ok and "" or ": " .. tostring(path)) }
    end
    return { path = path, platform = platform(), features = features(catalog), record_history = Photos.recordsHistory(catalog),
        guard = CatalogGuard.state() }
end

return CatalogInfo
