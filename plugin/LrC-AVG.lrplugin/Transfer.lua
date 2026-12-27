-- Automaat's file and collection commands, added back (GitHub issue #55 [stated: Jim, 2026-10-02, "Need
-- to add back original Automaat functionality that was dropped": export_photos, create_collection,
-- add_to_collection, import_photos]; plugin 0.17.0). Each handler runs in its own task (Dispatch.lua)
-- and returns a result table, or nil plus an error table { code, message, recoverable } (PRD NFR-7).
--
-- create_collection { name, set_path }: the collection `name` inside the collection sets `set_path`
--   (a list of names, top level first; empty for the top level), each made when missing. An existing
--   one, matched case aside as KeywordTree.fold does, is returned with created = false, not made again.
-- collection_photos { collection_id, uuids, remove }: puts the photos into the collection, or takes
--   them out with remove = true; `before_in` and `after_in` list which of them were in it before and
--   after, as lr_set_rating reads before and after (Library.lua).
-- export_photo { photo_uuid, format, quality, long_edge | width + height, bit_depth, settings }: one photo,
--   exported by LrExportSession into a new folder of its own under <temp>\LrC-AVG\exports, as
--   Preview.lua exports a preview; the engine moves the files into the user's folder
--   (engine\src\library\files.ts), so a name already there is handled by engine code, not by
--   Lightroom's collision setting. `settings` (issue #351) are more export settings, from an export preset:
--   only the keys of SETTINGS below, each value checked, anything else refused; the answer lists them.
-- import_photo { path }: one file added in place with addPhoto, unless the catalog already holds a
--   photo at that path (status "already"). With stack_with (plugin 1.9.0, issue #139), a photo's uuid, the
--   file goes below that photo in its stack, addPhoto(path, top, "below"), and its stack is read back. Which
--   files to stack is the engine's choice (engine\src\library\stack-groups.ts). Each import is its own write
--   gate, which S11 needed: the photo stacked with was committed in an earlier gate [handle:
--   docs\reports\phase8.5\S11.md "Pre-run findings", withWriteAccessDo; the S11 results, `import_stack`].
--
-- SDK facts: createCollection(name, parent, canReturnPrior), createCollectionSet(name, parent,
-- canReturnPrior) and addPhoto(path, ...) need write access; findPhotoByPath(path, caseSensitivity)
-- and getCollectionByLocalIdentifier need a task [handle: https://lrc.mcor.dev/modules/LrCatalog.html,
-- read 2026-10-04]. LrCollection addPhotos and removePhotos need write access and do nothing to a
-- smart collection [handle: https://lrc.mcor.dev/modules/LrCollection.html, read 2026-10-04]. The SDK
-- pages list no call that removes a photo from the catalog [handle: the LrCatalog page above], so an
-- import cannot be undone from code. Export settings: format "JPEG", "PNG", "TIFF" and size_resizeType
-- "wh" are the values Lightroom wrote into its own presets, jpeg_quality on a 0-1 scale, and
-- export_bitDepth a key it writes (16) [handle: %APPDATA%\Adobe\Lightroom\Export Presets\ "User
-- Presets\PNG Preset.lrtemplate", "Lightroom Presets\For Email (Hard Drive).lrtemplate", "Lightroom
-- Presets\Burn Full-Sized JPEGs.lrtemplate", read 2026-10-04]; "ORIGINAL" is [upstream claim:
-- vendor\automaat\plugin\LightroomMCP.lrplugin\HandlerExport.lua:23-28]. The rest is Preview.lua's.
-- Collection and set getters run in read gates, as Library.listCollections reads them.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrExportSession = import 'LrExportSession'
local LrFileUtils = import 'LrFileUtils'
local LrPathUtils = import 'LrPathUtils'
local LrTasks = import 'LrTasks'
local LrUUID = import 'LrUUID'

local Gate = require 'Gate'
local KeywordTree = require 'KeywordTree'
local Metadata = require 'Metadata'
local Photos = require 'Photos'

local Transfer = {}

-- The most photos one collection_photos command takes (engine\src\library\files.ts MAX_COLLECTION_PHOTOS).
Transfer.MAX_UUIDS = 500
Transfer.MAX_EDGE = 65000

local FORMATS = { jpeg = "JPEG", png = "PNG", tiff = "TIFF", original = "ORIGINAL" }

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function whole(v, min, max)
    return type(v) == "number" and v == math.floor(v) and v >= min and v <= max
end

local function nonEmpty(s)
    return type(s) == "string" and s:match("%S") ~= nil
end

function Transfer.exportDirectory()
    return LrPathUtils.child(LrPathUtils.child(LrPathUtils.getStandardFilePath("temp"), "LrC-AVG"), "exports")
end

-- --- Collections.

-- The child of `owner` (the catalog or a collection set) named `name`, case aside; sets or collections.
-- Called inside a read gate.
local function childNamed(owner, name, sets)
    local list = sets and owner:getChildCollectionSets() or owner:getChildCollections()
    local want = KeywordTree.fold(name)
    for _, child in ipairs(list or {}) do
        if KeywordTree.fold(child:getName()) == want then return child end
    end
    return nil
end

-- "Set / Subset" the collection is in, or nil at the top level. Runs inside the caller's gate.
function Transfer.setPathOf(collection)
    local names, parent = {}, collection:getParent()
    while parent do
        table.insert(names, 1, parent:getName())
        parent = parent:getParent()
    end
    return #names > 0 and table.concat(names, " / ") or nil
end

-- The collection's id, name, set path ("Set / Subset", nil at the top level), smart flag and photo count.
-- Plugin 1.5.0 (issue #218): getPhotos runs after the read gate, since a smart collection's getPhotos runs a
-- catalog search, which deadlocks inside the gate on Windows [upstream claim: Automaat/lightroom-mcp@1040453
-- plugin/LightroomMCP.lrplugin/HandlerCollections.lua:443-446] (rule 03: yielding queries outside the gate).
function Transfer.describeCollection(catalog, collection)
    local d = { local_id = collection.localIdentifier }
    catalog:withReadAccessDo(function()
        d.name = collection:getName()
        -- isSmartCollection(), not type(): on LrC 15.6 type() did not say "LrSmartCollection" for a smart
        -- collection [handle: docs\reports\phase11\CATALOG-PARITY.md run 1, `smart: false`].
        d.smart = collection:isSmartCollection() == true
        d.set_path = Transfer.setPathOf(collection)
    end)
    d.photo_count = #(collection:getPhotos() or {})
    return d
end
local describeCollection = Transfer.describeCollection

-- Checks `name` and `set_path` of a create command; returns nil, or the error table.
function Transfer.badName(name, setPath)
    if not nonEmpty(name) then return { code = "bad_request", message = "name must be a non-empty string", recoverable = false } end
    if type(setPath) ~= "table" then return { code = "bad_request", message = "set_path must be a list of names", recoverable = false } end
    for _, level in ipairs(setPath) do
        if not nonEmpty(level) then return { code = "bad_request", message = "every set_path level must be a non-empty string", recoverable = false } end
    end
    return nil
end

-- The collection `name` inside the sets `setPath`, case aside, or nil (read in a read gate).
function Transfer.existing(catalog, setPath, name)
    local existing
    catalog:withReadAccessDo(function()
        local owner = catalog
        for _, level in ipairs(setPath) do
            owner = childNamed(owner, level, true)
            if not owner then return end
        end
        existing = childNamed(owner, name, false)
    end)
    return existing
end

function Transfer.createCollection(payload)
    local name, setPath = payload.name, payload.set_path or {}
    local bad = Transfer.badName(name, setPath)
    if bad then return nil, bad end
    local catalog = LrApplication.activeCatalog()
    local existing = Transfer.existing(catalog, setPath, name)
    if existing then
        local d = describeCollection(catalog, existing)
        if d.smart then return fail("smart_collection", "a smart collection named " .. d.name .. " is already there") end
        d.created = false
        return d
    end
    local made
    local status, err = Gate.write(catalog, "AVG create collection", function()
        local parent = nil
        for _, level in ipairs(setPath) do parent = catalog:createCollectionSet(level, parent, true) end
        made = catalog:createCollection(name, parent, true)
    end)
    if not status then return nil, err end
    if not made then return fail("create_failed", "Lightroom made no collection named " .. name, true) end
    local d = describeCollection(catalog, made)
    d.created = true
    return d
end

-- The uuids, among `found`, of the photos in the collection; or nil plus the error text.
local function membersOf(catalog, collection, found)
    local ok, inIds = LrTasks.pcall(function()
        local ids = {}
        catalog:withReadAccessDo(function()
            for _, photo in ipairs(collection:getPhotos() or {}) do ids[photo.localIdentifier] = true end
        end)
        return ids
    end)
    if not ok then return nil, tostring(inIds) end
    local uuids = {}
    for _, f in ipairs(found) do
        if inIds[f.photo.localIdentifier] then uuids[#uuids + 1] = f.uuid end
    end
    return uuids
end

-- Once `before_in` is read the command answers ok, as Library.lua's writes do: a write gate that
-- raises comes back as `write_error`, a failed read-back as `after_error`.
function Transfer.collectionPhotos(payload)
    local id, uuids, remove = payload.collection_id, payload.uuids, payload.remove == true
    if not whole(id, 0, math.huge) then return fail("bad_request", "collection_id must be a whole number") end
    if type(uuids) ~= "table" or #uuids == 0 or #uuids > Transfer.MAX_UUIDS then
        return fail("bad_request", "uuids must list 1 to " .. Transfer.MAX_UUIDS .. " photos")
    end
    local catalog = LrApplication.activeCatalog()
    local collection = catalog:getCollectionByLocalIdentifier(id)
    if not collection then return fail("unknown_collection", "no collection has id " .. tostring(id)) end
    local kind, smart
    catalog:withReadAccessDo(function()
        kind = collection:type()
        if kind == "LrCollection" or kind == "LrSmartCollection" then smart = collection:isSmartCollection() == true end
    end)
    if kind ~= "LrCollection" and kind ~= "LrSmartCollection" then return fail("unknown_collection", "id " .. tostring(id) .. " is a " .. tostring(kind) .. ", not a collection") end
    if smart then return fail("smart_collection", "collection " .. tostring(id) .. " is a smart collection: Lightroom fills it by its rules") end
    local found, notFound = {}, {}
    for i, uuid in ipairs(uuids) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1: yield between photos
        local ok, photo = LrTasks.pcall(function() return type(uuid) == "string" and catalog:findPhotoByUuid(uuid) or nil end)
        if ok and photo then found[#found + 1] = { uuid = uuid, photo = photo } else notFound[#notFound + 1] = tostring(uuid) end
    end
    local beforeIn, err = membersOf(catalog, collection, found)
    if not beforeIn then return fail("read_failed", "collection photos: " .. err, true) end
    local isIn = {}
    for _, uuid in ipairs(beforeIn) do isIn[uuid] = true end
    local change = {}
    for _, f in ipairs(found) do
        if (isIn[f.uuid] == true) == remove then change[#change + 1] = f.photo end
    end
    local writeErr
    if #change > 0 then
        local ok, raised = LrTasks.pcall(Gate.run, catalog, remove and "AVG remove from collection" or "AVG add to collection", function()
            if remove then collection:removePhotos(change) else collection:addPhotos(change) end
        end)
        if not ok then writeErr = tostring(raised) end
    end
    local afterIn, afterErr = membersOf(catalog, collection, found)
    local d = describeCollection(catalog, collection)
    return { collection_id = id, name = d.name, before_in = beforeIn, after_in = afterIn, not_found = notFound,
        write_error = writeErr, after_error = afterErr }
end

-- --- Export.

-- The export settings a preset may add (issue #351), the engine's list again (engine\src\library\
-- export-preset-settings.ts). Names, types and values: SDK Guide (16.1), export settings properties; those tried
-- here and what the files held: docs\reports\phase11\EXPORT-PRESETS-351.md. Never here: destination, collisions, re-import, post-processing, service, video.
local function oneOf(...)
    local set = {}
    for _, v in ipairs({ ... }) do set[v] = true end
    return function(v) return set[v] == true end
end
local function boolean(v) return type(v) == "boolean" end
local function positive(v) return type(v) == "number" and v > 0 and v <= 100000 end
local function pixels(v) return whole(v, 1, Transfer.MAX_EDGE) end
local function count(v) return whole(v, 0, 2 ^ 53) end
-- A naming text that cannot name a folder.
local function nameText(v)
    return type(v) == "string" and #v <= 1000 and not v:find("[/\\%c:]") and not v:find("..", 1, true)
end

local SETTINGS = {
    LR_renamingTokensOn = boolean, LR_tokens = nameText, LR_tokenCustomString = nameText, LR_initialSequenceNumber = count,
    LR_extensionCase = oneOf("lowercase", "uppercase"),
    LR_export_colorSpace = oneOf("sRGB", "AdobeRGB", "ProPhotoRGB", "DisplayP3"), LR_export_bitDepth = oneOf(8, 16),
    LR_outputSharpeningOn = boolean, LR_outputSharpeningMedia = oneOf("screen", "matte", "glossy"), LR_outputSharpeningLevel = oneOf(1, 2, 3),
    LR_embeddedMetadataOption = oneOf("copyrightOnly", "copyrightAndContactOnly", "allExceptCameraInfo", "all"),
    LR_minimizeEmbeddedMetadata = boolean, LR_removeFaceMetadata = boolean,
    LR_metadata_keywordOptions = oneOf("lightroomHierarchical", "flat"),
    LR_size_doConstrain = boolean, LR_size_resizeType = oneOf("longEdge", "shortEdge", "megapixels"), LR_size_megapixels = positive,
    LR_size_maxWidth = pixels, LR_size_maxHeight = pixels, LR_size_doNotEnlarge = boolean,
    LR_size_resolution = positive, LR_size_resolutionUnits = oneOf("inch", "cm"),
    LR_jpeg_useLimitSize = boolean, LR_jpeg_limitSize = count,
    LR_tiff_compressionMethod = oneOf("compressionMethod_None", "compressionMethod_LZW", "compressionMethod_ZIP"),
    LR_useWatermark = boolean, LR_watermarking_id = function(v) return nonEmpty(v) and #v <= 200 end,
}

-- The sorted keys of `settings`, or nil plus why one is refused.
local function settingKeys(settings)
    if type(settings) ~= "table" then return nil, "settings must be an object" end
    local keys = {}
    for key, value in pairs(settings) do
        if not SETTINGS[key] then return nil, "settings: " .. tostring(key) .. " is not a setting an export takes" end
        if not SETTINGS[key](value) then return nil, "settings: " .. key .. " has a value it cannot take" end
        keys[#keys + 1] = key
    end
    table.sort(keys)
    return keys
end

local function exportSettings(payload, dir, format)
    local s = {
        LR_export_destinationType = "specificFolder",
        LR_export_destinationPathPrefix = dir,
        LR_export_useSubfolder = false,
        LR_format = format,
        LR_export_colorSpace = "sRGB",
        LR_size_units = "pixels",
        LR_outputSharpeningOn = false,
        LR_collisionHandling = "overwrite", -- the folder is new and empty: nothing to collide with
        LR_reimportExportedPhoto = false,
        LR_size_doConstrain = false,
    }
    if format == "JPEG" then s.LR_jpeg_quality = (payload.quality or 90) / 100 end
    if format == "PNG" or format == "TIFF" then s.LR_export_bitDepth = payload.bit_depth or 8 end
    -- "When true, Lightroom Classic strips all GPS location metadata from the photo on export" [handle: Lightroom Classic
    -- SDK Guide.pdf, chapter 3, "Metadata section properties", LR_removeLocationMetadata] (issue #327).
    -- Always said: left out, Lightroom wrote no position either, false kept it [handle: docs\reports\phase11\FIXES-2026-12.md "Run 3"].
    if format ~= "ORIGINAL" then s.LR_removeLocationMetadata = payload.remove_location ~= false end
    if payload.long_edge then
        s.LR_size_doConstrain, s.LR_size_resizeType = true, "longEdge"
        s.LR_size_maxWidth, s.LR_size_maxHeight = payload.long_edge, payload.long_edge
    elseif payload.width then
        s.LR_size_doConstrain, s.LR_size_resizeType = true, "wh"
        s.LR_size_maxWidth, s.LR_size_maxHeight = payload.width, payload.height
    end
    for key, value in pairs(payload.settings or {}) do s[key] = value end
    return s
end

local function badExport(payload)
    if not FORMATS[payload.format] then return "format must be jpeg, png, tiff or original" end
    if payload.quality ~= nil and not whole(payload.quality, 1, 100) then return "quality must be a whole number from 1 to 100" end
    if payload.bit_depth ~= nil and payload.bit_depth ~= 8 and payload.bit_depth ~= 16 then return "bit_depth must be 8 or 16" end
    if payload.long_edge ~= nil and not whole(payload.long_edge, 1, Transfer.MAX_EDGE) then return "long_edge must be a whole number of pixels" end
    if (payload.width == nil) ~= (payload.height == nil) then return "width and height go together" end
    if payload.width ~= nil and not (whole(payload.width, 1, Transfer.MAX_EDGE) and whole(payload.height, 1, Transfer.MAX_EDGE)) then
        return "width and height must be whole numbers of pixels"
    end
    if payload.remove_location ~= nil and (type(payload.remove_location) ~= "boolean" or (payload.remove_location and payload.format == "original")) then
        return "remove_location must be true or false, and not true with format original"
    end
    if payload.width ~= nil and payload.long_edge ~= nil then return "give long_edge or width and height, not both" end
    return nil
end

function Transfer.exportPhoto(payload)
    local why = badExport(payload)
    if why then return fail("bad_request", why) end
    local keys = nil
    if payload.settings ~= nil then
        keys, why = settingKeys(payload.settings)
        if not keys then return fail("bad_request", why) end
    end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local missing = Photos.missing(catalog, photo)
    if missing then return nil, missing end
    local dir = LrPathUtils.child(Transfer.exportDirectory(), LrUUID.generateUUID())
    LrFileUtils.createAllDirectories(dir)
    local t0 = LrDate.currentTime()
    -- No write gate: an export does not write to the catalog (Preview.lua).
    local session = LrExportSession { photosToExport = { photo }, exportSettings = exportSettings(payload, dir, FORMATS[payload.format]) }
    session:doExportOnCurrentTask()
    local files = {}
    for file in LrFileUtils.files(dir) do files[#files + 1] = file end
    local removed = nil
    if payload.format ~= "original" then removed = payload.remove_location ~= false end
    if #files == 0 then return fail("export_failed", "Lightroom's export wrote no file for " .. tostring(d.filename), true) end
    return { uuid = d.uuid, filename = d.filename, dir = dir, files = files, remove_location = removed, settings = keys, export_ms = (LrDate.currentTime() - t0) * 1000 }
end

-- --- Import.

function Transfer.importPhoto(payload)
    local path, stackWith = payload.path, payload.stack_with
    if not nonEmpty(path) then return fail("bad_request", "path must be a non-empty string") end
    if stackWith ~= nil and not nonEmpty(stackWith) then return fail("bad_request", "stack_with must be a photo's uuid") end
    if LrFileUtils.exists(path) ~= "file" then return fail("not_found", "no file at " .. path) end
    local catalog = LrApplication.activeCatalog()
    local okFind, existing = LrTasks.pcall(function() return catalog:findPhotoByPath(path) end)
    if not okFind then return fail("lookup_failed", "findPhotoByPath: " .. tostring(existing), true) end
    if existing then
        local d = Photos.describe(catalog, existing)
        return { status = "already", uuid = d.uuid, filename = d.filename, capture_time = d.capture_time }
    end
    local top -- found outside the gate (rule 03: yielding queries stay outside it)
    if stackWith then
        local okTop, found = LrTasks.pcall(function() return catalog:findPhotoByUuid(stackWith) end)
        if not okTop then return fail("lookup_failed", "findPhotoByUuid: " .. tostring(found), true) end
        if not found then return fail("unknown_photo", "no photo in the catalog has uuid " .. stackWith .. " to stack with; nothing was imported") end
        top = found
    end
    local photo
    local function add()
        if top then photo = catalog:addPhoto(path, top, "below") else photo = catalog:addPhoto(path) end
    end
    local okAdd, status, err = LrTasks.pcall(Gate.write, catalog, "AVG import photo", add)
    KeywordTree.forget() -- a file's own keywords may join the Keyword List on import [inference]: list_keywords walks again
    if not okAdd then return fail("import_failed", "Lightroom did not import " .. path .. ": " .. tostring(status)) end
    if not status then return nil, err end
    if not photo then return fail("import_failed", "Lightroom added no photo for " .. path, true) end
    -- capture_time (plugin 0.21.0, issue #139): whether Lightroom has read dateTimeOriginal this soon
    -- after addPhoto is [unverified]; nil leaves it out, and the engine says null.
    local d = Photos.describe(catalog, photo)
    -- The stack read in a read gate of its own, after the write gate committed: false outside one, nil when the read fails.
    local stack = nil
    if top then stack = Metadata.stackOf(catalog, photo) end
    return { status = "imported", uuid = d.uuid, filename = d.filename, capture_time = d.capture_time, stack = stack }
end

return Transfer
