-- Metadata presets (GitHub issue #309 group 1; upstream's list_metadata_presets and apply_metadata_preset
-- [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerMetadataPresets.lua],
-- written here, not copied).
--
-- list_metadata_presets {}: LrApplication.metadataPresets(), a table of name -> "UUID or path to the preset's
--   definition" [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\LrApplication.html,
--   metadataPresets], as { presets = { { name, id } } } sorted by name.
-- apply_metadata_preset { photo_uuid, preset_id }: photo:applyMetadataPreset(presetId) in a write gate
--   [handle: modules\LrPhoto.html, applyMetadataPreset]. Only an id that the listing holds now is passed on, since
--   an id can be a path. A preset can write any metadata field, so the photo is read before and after with
--   getFormattedMetadata() ("return an array of all available metadata fields as key/value pairs if nil" [handle:
--   LrPhoto.html, getFormattedMetadata]) and its keyword paths; `changes` lists only what differs, a field the photo
--   does not hold as "". If the all-fields read raises or gives no table, lr_set_iptc's fields are read instead and
--   `partial` is true. Which keys the all-fields table holds, and whether Lightroom raises or ignores a preset it
--   does not take, is [unverified]: Lightroom was not run.
-- create_metadata_preset { dir, file, name, text } (issue #330): the SDK makes no metadata preset [handle: LrApplication.html
--   names only metadataPresets], so the engine composes the file (engine\src\library\metadata-presets.ts) and it is written
--   here, by Lightroom's own process. Only a new .lrtemplate file directly in a folder called "Metadata Presets", and never
--   under a name the listing has. Answers its path and the listing read again; Lightroom 16.1
--   lists it only after a restart [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Observed"].

local LrApplication = import 'LrApplication'
local LrFileUtils = import 'LrFileUtils'
local LrPathUtils = import 'LrPathUtils'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local KeywordTree = require 'KeywordTree'
local Metadata = require 'Metadata'
local Photos = require 'Photos'

local MetadataPresets = {}

local MAX_DEPTH = 6
-- The same keywords as `keywords` (paths), in another form.
local SKIP = { keywordTags = true, keywordTagsForExport = true }

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

function MetadataPresets.list()
    local out = {}
    for name, id in pairs(LrApplication.metadataPresets() or {}) do
        if type(name) == "string" and type(id) == "string" then out[#out + 1] = { name = name, id = id } end
    end
    table.sort(out, function(a, b) return a.name < b.name end)
    return { presets = out }
end

-- A value Json.lua can write: anything that is not a string, number, boolean or table becomes its tostring.
local function plain(v, depth)
    local t = type(v)
    if t == "string" or t == "number" or t == "boolean" then return v end
    if t ~= "table" or depth >= MAX_DEPTH then return tostring(v) end
    local out = {}
    for k, item in pairs(v) do out[k] = plain(item, depth + 1) end
    return out
end

local function same(a, b)
    if type(a) ~= "table" or type(b) ~= "table" then return a == b end
    for k, v in pairs(a) do
        if not same(v, b[k]) then return false end
    end
    for k in pairs(b) do
        if a[k] == nil then return false end
    end
    return true
end

-- The photo's fields and its sorted keyword paths, or nil plus the error. `partial`: only lr_set_iptc's fields.
local function snapshot(catalog, photo, partial)
    local all
    if not partial then
        local ok, value
        catalog:withReadAccessDo(function() ok, value = LrTasks.pcall(photo.getFormattedMetadata, photo, nil) end)
        if ok and type(value) == "table" then all = value else partial = true end
    end
    if not all then
        local text, err = Metadata.textOf(catalog, photo)
        if not text then return nil, err end
        all = text
    end
    local fields = {}
    for key, v in pairs(all) do
        if not SKIP[key] then fields[key] = plain(v, 0) end
    end
    local keywords, keywordsErr = KeywordTree.ofPhoto(catalog, photo)
    if not keywords then return nil, "keywords: " .. keywordsErr end
    table.sort(keywords.paths)
    fields.keywords = keywords.paths
    return fields, nil, partial
end

-- What differs; every field of `before`, empty ones too, when `after` is nil.
local function changes(before, after)
    local keys, seen, out = {}, {}, {}
    for _, t in ipairs({ before, after or {} }) do
        for k in pairs(t) do
            if not seen[k] then
                seen[k] = true
                keys[#keys + 1] = k
            end
        end
    end
    table.sort(keys)
    for _, k in ipairs(keys) do
        local a, b = before[k], after and after[k]
        if a == nil then a = "" end
        if b == nil then b = "" end
        if not after or not same(a, b) then out[#out + 1] = { field = k, before = a, after = b } end
    end
    return out
end

function MetadataPresets.apply(payload)
    local id = payload.preset_id
    local known = false
    for _, preset in ipairs(MetadataPresets.list().presets) do
        if preset.id == id then known = true end
    end
    if not known then return fail("unknown_preset", "no metadata preset has the id " .. tostring(id)) end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err, partial = snapshot(catalog, photo, false)
    if not before then return fail("read_failed", "metadata: " .. tostring(err), true) end
    local busy
    local ok, writeErr = LrTasks.pcall(function()
        local _, gateErr = Gate.write(catalog, "AVG apply metadata preset", function() photo:applyMetadataPreset(id) end)
        busy = gateErr
    end)
    if busy then return nil, busy end
    KeywordTree.forget() -- a preset can add keywords
    local after, afterErr, afterPartial = snapshot(catalog, photo, partial)
    -- A read-back that fell back on its own cannot be compared: every other field would read as emptied.
    if after and afterPartial and not partial then after, afterErr = nil, "the all-fields read failed after the write" end
    -- With no read-back, `changes` carries every value held before (after = ""), so none is lost.
    return { uuid = d.uuid, filename = d.filename, changes = changes(before, after), partial = partial or nil,
        write_error = (not ok) and tostring(writeErr) or nil, after_error = (not after) and tostring(afterErr) or nil }
end

function MetadataPresets.create(payload)
    local dir, file, name, text = payload.dir, payload.file, payload.name, payload.text
    if type(dir) ~= "string" or type(file) ~= "string" or type(name) ~= "string" or type(text) ~= "string"
        or LrPathUtils.leafName(dir) ~= "Metadata Presets" or not file:match("^[^/\\:]+%.lrtemplate$") then
        return fail("bad_payload", "not a metadata preset file")
    end
    for _, preset in ipairs(MetadataPresets.list().presets) do
        if preset.name:lower() == name:lower() then return fail("preset_exists", "a metadata preset is already called " .. preset.name) end
    end
    local path = LrPathUtils.child(dir, file)
    if LrFileUtils.exists(path) then return fail("preset_exists", "a preset file is already there: " .. path) end
    LrFileUtils.createAllDirectories(dir)
    local fh, err = io.open(path, "wb")
    if not fh then return fail("write_failed", "the preset file could not be opened: " .. tostring(err)) end
    local wrote, writeErr = fh:write(text)
    local closed, closeErr = fh:close()
    if not (wrote and closed) then
        LrFileUtils.delete(path) -- the file this call has just made
        return fail("write_failed", "the preset file could not be written: " .. tostring(writeErr or closeErr))
    end
    return { path = path, presets = MetadataPresets.list().presets }
end

return MetadataPresets
