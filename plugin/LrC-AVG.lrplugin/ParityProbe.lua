-- A SPIKE, used only by `npm run parity:probes` and `parity:session` (engine\src\devtools\parity\probes\), on photos those
-- imported into the marked checks catalog. No tool calls it. Each op makes one SDK call the plugin does not make yet and
-- answers what came of it; a refusal by Lightroom is a result (`error`), not a failure. Remove it when the parity run is done.
--
-- parity_probe { op, photo_uuid, ... }:
--   "export"   settings: an export with these settings as they are (issue #282): { files, error? }
--   "metadata" values, clear: photo:setRawMetadata, one write gate a key, read back after the gate closed (issues #352, #359):
--              { fields = { [key] = { before?, after?, error? } } }
--   "property" field, value?, private: photo:setPropertyForPlugin in withWriteAccessDo or, private, in
--              withPrivateWriteAccessDo (issue #403): { value? }
--   "undo"     LrUndo.undo(): { could }
--   "mask"     LrDevelopController.createNewMask(mask_type, subtype) on the photo open in Develop (issue #361): { result? }
--   "people"   act "open" | "detect" | "remove" | "manual" in the Remove tool (issue #373): { tool?, callback_ms? }
--   "visible"  catalog:getMultipleSelectedOrAllPhotos() (issues #370, #375): { count, uuids } (at most 200)
--   "filter"   set?, restore?: catalog:getCurrentViewFilter(), after setViewFilter(set) when given; restore puts back the
--              filter there was before the first set: { filter, changed? }
--   "source"   opens the photo's folder; restore puts back the sources there were before: {}
--   "spot"     moves spot `index` with moveSelectedSpot(leftOrRight, upOrDown, horizontal, vertical, source) (issue #372)
--   "photoshop" LrDevelopController.editInPhotoshop(), in Jim's session only (issue #398)
--   "publish_folders" names, uuids: published folders of these names, with these photos, in the first Hard Drive publish service
--              (never another service's): { service_id, service, collection_ids }; "publish_drop" deletes those it made (issue #377)
-- [handle: API Reference 16.1, modules\LrPhoto.html, LrPublishService.html, LrPublishedCollection.html, LrCatalog.html, LrUndo.html, LrDevelopController.html].

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrExportSession = import 'LrExportSession'
local LrFileUtils = import 'LrFileUtils'
local LrPathUtils = import 'LrPathUtils'
local LrTasks = import 'LrTasks'
local LrUUID = import 'LrUUID'
local LrUndo = import 'LrUndo'

local Gate = require 'Gate'
local Log = require 'Log'
local Photos = require 'Photos'
local Transfer = require 'Transfer'

local ParityProbe = {}

local MAX_UUIDS = 200
-- The callback of the last "remove".
local last = {}

local function uuidOf(photo) return photo:getRawMetadata("uuid") end

local ops = {}

function ops.export(p, _, photo)
    local dir = LrPathUtils.child(Transfer.exportDirectory(), LrUUID.generateUUID())
    LrFileUtils.createAllDirectories(dir)
    local s = { LR_export_destinationType = "specificFolder", LR_export_destinationPathPrefix = dir, LR_export_useSubfolder = false,
        LR_collisionHandling = "overwrite", LR_reimportExportedPhoto = false }
    for k, v in pairs(p.settings) do s[k] = v end
    local session = LrExportSession { photosToExport = { photo }, exportSettings = s }
    session:doExportOnCurrentTask()
    local files = {}
    for file in LrFileUtils.files(dir) do files[#files + 1] = file end
    return { dir = dir, files = files }
end

function ops.metadata(p, catalog, photo)
    local fields, keys = {}, {}
    for k in pairs(p.values or {}) do keys[#keys + 1] = k end
    for _, k in ipairs(p.clear or {}) do keys[#keys + 1] = k end
    table.sort(keys)
    -- Raw where Lightroom has the key raw (the position), else formatted (most IPTC fields).
    local function read(k)
        local ok, v = LrTasks.pcall(function() return photo:getRawMetadata(k) end)
        if not ok or v == nil then ok, v = LrTasks.pcall(function() return photo:getFormattedMetadata(k) end) end
        if ok and v == nil then return nil end
        if ok and (type(v) == "string" or type(v) == "number" or type(v) == "boolean") then return v end
        if ok and type(v) == "table" then return "a table" end
        return nil
    end
    for _, k in ipairs(keys) do
        local f = { before = read(k) }
        local ok, err = LrTasks.pcall(Gate.run, catalog, "AVG parity probe " .. k, function() photo:setRawMetadata(k, (p.values or {})[k]) end)
        if not ok then f.error = tostring(err) end
        fields[k] = f
    end
    LrTasks.sleep(1)
    for _, k in ipairs(keys) do fields[k].after = read(k) end
    return { fields = fields }
end

function ops.property(p, catalog, photo)
    if p.write then
        local function set() photo:setPropertyForPlugin(_PLUGIN, p.field, p.value) end
        if p.private then catalog:withPrivateWriteAccessDo(set, { timeout = 30 }) else Gate.run(catalog, "AVG parity probe property", set) end
    end
    return { value = photo:getPropertyForPlugin(_PLUGIN, p.field) }
end

function ops.undo()
    local could = LrUndo.canUndo() == true
    if could then LrUndo.undo() end
    LrTasks.sleep(1)
    return { could = could }
end

function ops.mask(p)
    -- With Masking open first, as Masks.createAiMaskDc's callers found it needs [handle: MaskSelect.lua, MaskProbe.lua].
    if LrDevelopController.getSelectedTool() ~= "masking" then
        LrDevelopController.goToMasking()
        LrTasks.sleep(2)
    end
    local result = LrDevelopController.createNewMask(p.mask_type, p.subtype)
    return { result = type(result) ~= "table" and result ~= nil and tostring(result) or type(result) }
end

function ops.people(p)
    if p.act == "open" then LrDevelopController.goToRemove(nil, "distractingPeopleRemoval") end
    if p.act == "manual" then LrDevelopController.goToRemove(nil, "manualRemove") end
    local detected
    if p.act == "detect" then detected = LrDevelopController.detectDistractingPeople() end
    if p.act == "remove" then
        local mine = { at = LrDate.currentTime() }
        last = mine
        LrDevelopController.applyRemovalOnDetectedDistractingPeople(function() mine.callback_ms = (LrDate.currentTime() - mine.at) * 1000 end)
    end
    local ok, tool = LrTasks.pcall(LrDevelopController.getSelectedTool)
    return { tool = ok and tool or nil, detected = detected ~= nil and tostring(detected) or nil, callback_ms = last.callback_ms }
end

function ops.visible(_, catalog)
    local photos, uuids = catalog:getMultipleSelectedOrAllPhotos(), {}
    for i = 1, math.min(#photos, MAX_UUIDS) do uuids[i] = uuidOf(photos[i]) end
    return { count = #photos, uuids = uuids }
end

-- What "filter" and "source" found before their first change, put back by `restore`.
local was = {}

function ops.filter(p, catalog)
    local changed
    if type(p.set) == "table" then
        was.filter = was.filter or catalog:getCurrentViewFilter()
        changed = catalog:setViewFilter(p.set)
    elseif p.restore and was.filter then
        changed = catalog:setViewFilter(was.filter)
        was.filter = nil
    end
    LrTasks.sleep(1)
    local out = {}
    for k, v in pairs(catalog:getCurrentViewFilter() or {}) do
        if type(v) ~= "table" then out[tostring(k)] = v end
    end
    return { filter = out, changed = changed }
end

function ops.source(p, catalog, photo)
    if p.restore then
        if was.sources then catalog:setActiveSources(was.sources) end
        was.sources = nil
    else
        was.sources = was.sources or catalog:getActiveSources()
        catalog:setActiveSources({ catalog:getFolderByPath(LrPathUtils.parent(photo:getRawMetadata("path"))) })
    end
    LrTasks.sleep(2)
    return {}
end

function ops.spot(p)
    LrDevelopController.goToRemove()
    LrTasks.sleep(2)
    LrDevelopController.setSelectedSpotIndex(p.index)
    LrTasks.sleep(0.5)
    LrDevelopController.moveSelectedSpot(p.leftOrRight, p.upOrDown, p.horizontal, p.vertical, p.source)
    LrTasks.sleep(1)
    return { selected = LrDevelopController.getSelectedSpotIndex() }
end

-- Adobe's own Hard Drive service; making, filling and deleting folders in it worked from here [handle:
-- docs\reports\phase11\PUBLISH-377.md "Observed", 2026-12-29].
local HARD_DRIVE = "com.adobe.ag.export.file"
local folders = {}

function ops.publish_folders(p, catalog)
    local service
    for _, s in ipairs(catalog:getPublishServices() or {}) do
        if not service and s:getPluginId() == HARD_DRIVE then service = s end
    end
    if not service then error("no Hard Drive publish service is set up", 0) end
    local photos, made, ids = {}, {}, {}
    for i, uuid in ipairs(p.uuids) do
        photos[i] = catalog:findPhotoByUuid(uuid)
        if not photos[i] then error("no photo " .. tostring(uuid), 0) end
    end
    Gate.run(catalog, "AVG publish folders", function()
        for i, name in ipairs(p.names) do made[i] = service:createPublishedCollection(name, nil, false) end
    end)
    for i in ipairs(p.names) do
        if not made[i] then error("Lightroom made no folder " .. p.names[i], 0) end
        folders[#folders + 1], ids[i] = made[i], made[i].localIdentifier
    end
    Gate.run(catalog, "AVG fill publish folders", function()
        for _, collection in ipairs(made) do collection:addPhotos(photos) end
    end)
    return { service_id = service.localIdentifier, service = service:getName(), collection_ids = ids }
end

function ops.publish_drop(_, catalog)
    local n = #folders
    Gate.run(catalog, "AVG delete publish folders", function()
        for i = n, 1, -1 do
            folders[i]:delete()
            folders[i] = nil
        end
    end)
    return { deleted = n }
end

function ops.photoshop()
    LrDevelopController.editInPhotoshop()
    return {}
end

local OPEN_IN_DEVELOP = { mask = true, people = true, spot = true, photoshop = true }
local NEEDS_PHOTO = { export = true, metadata = true, property = true, mask = true, people = true, spot = true, photoshop = true }

function ParityProbe.run(payload)
    local op = ops[payload.op]
    if not op then return nil, { code = "bad_request", message = "no such op: " .. tostring(payload.op), recoverable = false } end
    local catalog = LrApplication.activeCatalog()
    local photo, found
    if payload.photo_uuid ~= nil then
        photo, found = Photos.find(catalog, payload.photo_uuid)
        if not photo then return nil, found end
    end
    if not photo and (NEEDS_PHOTO[payload.op] or (op == ops.source and not payload.restore)) then
        return nil, { code = "bad_request", message = payload.op .. " needs photo_uuid", recoverable = false }
    end
    if OPEN_IN_DEVELOP[payload.op] and catalog:getTargetPhoto() ~= photo then
        return nil, { code = "target_mismatch", message = "the photo is not the active one in Lightroom; nothing was called", recoverable = false }
    end
    local at = LrDate.currentTime()
    local ok, out = LrTasks.pcall(op, payload, catalog, photo)
    local ms = (LrDate.currentTime() - at) * 1000
    if not ok then out = { error = tostring(out) } end
    Log.info(string.format("parity_probe: %s, %.0f ms %s", payload.op, ms, out.error or ""))
    out.ms = ms
    return out
end

return ParityProbe
