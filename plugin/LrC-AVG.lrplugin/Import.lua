-- import_photo (GitHub issue #55, plugin 0.17.0), moved out of Transfer.lua for issue #353 by size (rule 01).
--
-- import_photo { path }: one file added in place with addPhoto, unless the catalog already holds a
--   photo at that path (status "already"). With stack_with (plugin 1.9.0, issue #139), a photo's uuid, the
--   file goes below that photo in its stack, addPhoto(path, top, "below"), and its stack is read back. Which
--   files to stack is the engine's choice (engine\src\library\stack-groups.ts). Each import is its own write
--   gate, which S11 needed: the photo stacked with was committed in an earlier gate [handle:
--   docs\reports\phase8.5\S11.md "Pre-run findings", withWriteAccessDo; the S11 results, `import_stack`].
--   With metadata_preset and develop_preset (issue #353), a metadata preset's id and a Develop preset's uuid, addPhoto applies
--   them as it adds the photo: its 4th and 5th arguments, UUIDs, first in 12.5 [handle: API Reference 16.1,
--   modules\LrCatalog.html:547-551]. One the photo cannot be given is refused before the add, since what addPhoto does with an
--   unknown UUID is [unverified]; a photo already in the catalog is never changed. A Develop preset comes on
--   as saved, and the import does not compute its AI masks: update_ai_settings does, afterwards [handle:
--   docs\reports\phase11\IMPORT-FILES-411-353.md "Observed", LrC 16.1].
--
--   stack_position "above" (issue #398) puts the file above that photo instead: addPhoto takes "above" or "below" [handle: API
--   Reference 16.1, modules\LrCatalog.html:544]; that it then is the stack's top is [unverified].
--
-- SDK facts: addPhoto(path, ...) needs write access, findPhotoByPath(path, caseSensitivity) a task [handle:
-- https://lrc.mcor.dev/modules/LrCatalog.html, read 2026-10-04].

local LrApplication = import 'LrApplication'
local LrFileUtils = import 'LrFileUtils'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local KeywordTree = require 'KeywordTree'
local Metadata = require 'Metadata'
local MetadataPresets = require 'MetadataPresets'
local Photos = require 'Photos'

local Import = {}

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function nonEmpty(s)
    return type(s) == "string" and s:match("%S") ~= nil
end

-- What is wrong with a preset asked for, or nil. The Develop one must be found by developPresetByUuid, which does not find
-- LrC-AVG's own checkpoints [handle: API Reference 16.1, modules\LrApplication.html:520-522].
local function unknownPreset(meta, develop)
    if meta then
        local listed = false
        for _, preset in ipairs(MetadataPresets.list().presets) do
            if preset.id == meta then listed = true end
        end
        if not listed then return "no metadata preset has the id " .. meta end
    end
    if develop then
        local ok, preset = LrTasks.pcall(LrApplication.developPresetByUuid, develop)
        if not ok or not preset then return "no Develop preset has the uuid " .. develop end
    end
    return nil
end

function Import.photo(payload)
    local path, stackWith, position = payload.path, payload.stack_with, payload.stack_position or "below"
    local meta, develop = payload.metadata_preset, payload.develop_preset
    -- Before the path: the engine asks with empty ones whether this plugin knows them (engine\src\mcp\import-presets.ts).
    if meta ~= nil and not nonEmpty(meta) then return fail("bad_request", "metadata_preset must be a preset's id") end
    if develop ~= nil and not nonEmpty(develop) then return fail("bad_request", "develop_preset must be a preset's uuid") end
    if not nonEmpty(path) then return fail("bad_request", "path must be a non-empty string") end
    if stackWith ~= nil and not nonEmpty(stackWith) then return fail("bad_request", "stack_with must be a photo's uuid") end
    if position ~= "below" and position ~= "above" then return fail("bad_request", "stack_position must be above or below") end
    if LrFileUtils.exists(path) ~= "file" then return fail("not_found", "no file at " .. path) end
    local catalog = LrApplication.activeCatalog()
    local okFind, existing = LrTasks.pcall(function() return catalog:findPhotoByPath(path) end)
    if not okFind then return fail("lookup_failed", "findPhotoByPath: " .. tostring(existing), true) end
    if existing then
        local d = Photos.describe(catalog, existing)
        return { status = "already", uuid = d.uuid, filename = d.filename, capture_time = d.capture_time }
    end
    local unknown = unknownPreset(meta, develop)
    if unknown then return fail("unknown_preset", unknown .. "; nothing was imported") end
    local top -- found outside the gate (rule 03: yielding queries stay outside it)
    if stackWith then
        local okTop, found = LrTasks.pcall(function() return catalog:findPhotoByUuid(stackWith) end)
        if not okTop then return fail("lookup_failed", "findPhotoByUuid: " .. tostring(found), true) end
        if not found then return fail("unknown_photo", "no photo in the catalog has uuid " .. stackWith .. " to stack with; nothing was imported") end
        top = found
    end
    local photo
    local function add()
        if meta or develop then photo = catalog:addPhoto(path, top, top and position or nil, meta, develop)
        elseif top then photo = catalog:addPhoto(path, top, position)
        else photo = catalog:addPhoto(path) end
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

return Import
