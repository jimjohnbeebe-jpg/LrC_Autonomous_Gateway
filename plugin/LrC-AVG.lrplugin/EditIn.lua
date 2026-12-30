-- A photo handed to another program (GitHub issue #398): the user's list of approved programs, what the engine needs to know of the
-- photo, and Lightroom's own Edit in Photoshop. The TIFF for an approved program is made by export_photo, added above its
-- photo by import_photo, and opened by the engine (engine\src\mcp\tools-edit-in.ts); this file starts no program itself.
--   edit_in_info { photo_uuid } -> { editors = { { name, path, exists } }, invalid = { { entry, reason } }, photo }
--   edit_in_photoshop { photo_uuid } -> { status = "sent" }: the photo must be open in Develop (select_photo, in_develop)
--
-- The list is on the Plug-in Manager page only [stated: Jim, 2026-12-28, issue #398's comment]: one text in LrPrefs, programs
-- separated by "|", each a full path to an .exe on a drive, or "Name = path". No bridge command changes it, so the AI can
-- start only what the user listed. An entry that cannot be read is left out and named in `invalid`.
--
-- LrDevelopController.editInPhotoshop(): "Edit the current photo in Photoshop", SDK 7.4, no answer documented [handle: API
-- Reference 16.1, modules\LrDevelopController.html]. For a raw it opened no dialog, and the saved copy, "<name>-Edit.psd",
-- came into the catalog beside the photo, not stacked [handle: docs\reports\phase11\PHOTOSHOP-398.md "Probe P5"]. For a JPEG, TIFF
-- or PSD Lightroom is expected to ask in a dialog which file to edit [unverified], and an open window can hold the bridge up
-- [handle: docs\reports\phase11\UPKEEP-406-382.md], so only raws are let through.

local LrApplication = import 'LrApplication'
local LrApplicationView = import 'LrApplicationView'
local LrDevelopController = import 'LrDevelopController'
local LrDialogs = import 'LrDialogs'
local LrFileUtils = import 'LrFileUtils'
local LrPathUtils = import 'LrPathUtils'
local LrPrefs = import 'LrPrefs'
local LrStringUtils = import 'LrStringUtils'
local LrTasks = import 'LrTasks'
local LrView = import 'LrView'

local Photos = require 'Photos'

local EditIn = {}

EditIn.KEY = "approvedEditors"

local function trim(s)
    return (s:match("^%s*(.-)%s*$"))
end

local function unquoted(s)
    return trim((trim(s):gsub('^"(.*)"$', "%1")))
end

-- One entry as name and path, or nil and why not. A path may hold "=", so an entry that starts with a drive is all path.
local function entryOf(s)
    local name, path
    if s:match('^"?%a:[\\/]') then
        path = unquoted(s)
    else
        name, path = s:match("^([^=]*)=(.*)$")
        if not name then return nil, "not a full path to a program (for example C:\\Program Files\\Affinity\\Photo.exe)" end
        name, path = trim(name), unquoted(path)
        if name == "" then return nil, "no name before the =" end
    end
    if not path:match("^%a:[\\/]") then return nil, "not a full path on a drive of this PC" end
    if LrStringUtils.lower(path:sub(-4)) ~= ".exe" then return nil, "not an .exe" end
    return { name = name or (path:match("([^\\/]+)%.%w+$") or path), path = path }
end

-- The approved programs, and the entries that are not used with the reasons.
function EditIn.parse(text)
    local editors, invalid, taken = {}, {}, {}
    if text == nil then return editors, invalid end
    if type(text) ~= "string" then return editors, { { entry = tostring(text), reason = "the list is not text" } } end
    for part in (text:gsub("[\r\n]", "|") .. "|"):gmatch("([^|]*)|") do
        local s = trim(part)
        if s ~= "" then
            local e, why = entryOf(s)
            local key = e and LrStringUtils.lower(e.name)
            if e and taken[key] then e, why = nil, "a program named " .. e.name .. " is listed already; write \"Another name = path\"" end
            if e then
                taken[key] = true
                editors[#editors + 1] = e
            else
                invalid[#invalid + 1] = { entry = s, reason = why }
            end
        end
    end
    return editors, invalid
end

-- For the settings page: the list with the program at `path` added; unchanged when it is there already.
function EditIn.with(text, path)
    for _, e in ipairs((EditIn.parse(text))) do
        if LrStringUtils.lower(e.path) == LrStringUtils.lower(path) then return text end
    end
    local before = type(text) == "string" and trim(text) or ""
    return before == "" and path or (before .. " | " .. path)
end

local function pick()
    local files = LrDialogs.runOpenPanel { title = "Choose a program the AI may open photos in", prompt = "Add", canChooseFiles = true,
        canChooseDirectories = false, canCreateDirectories = false, allowsMultipleSelection = false, fileTypes = "exe" }
    return type(files) == "table" and files[1] or nil
end

-- The page's box (PluginInfoProvider.lua). The field takes a value as it is typed (`immediate`), so Done does not lose it.
function EditIn.box(f, prefs)
    if prefs[EditIn.KEY] == nil then prefs[EditIn.KEY] = "" end
    local items = { title = "Photo editors the AI may open (blank: only Lightroom's own Edit in Photoshop)", bind_to_object = prefs, fill_horizontal = 1,
        f:edit_field { value = LrView.bind(EditIn.KEY), immediate = true, width_in_chars = 75 },
        f:static_text { title = "Programs (.exe), separated by |. The AI cannot change this list, and opens a photo in one of them when you ask." },
        f:row {
            f:push_button { title = "Add a program...", action = function()
                LrTasks.startAsyncTask(function()
                    local path = pick()
                    if path then prefs[EditIn.KEY] = EditIn.with(prefs[EditIn.KEY], path) end
                end)
            end },
            f:push_button { title = "Clear the list", action = function() prefs[EditIn.KEY] = "" end },
        } }
    local _, invalid = EditIn.parse(prefs[EditIn.KEY])
    for _, i in ipairs(invalid) do items[#items + 1] = f:static_text { title = "Not used when this page opened: " .. i.entry .. ": " .. i.reason } end
    return f:group_box(items)
end

-- The photo by its uuid, with its original there: photo, description, format, path; or nil and the error.
local function find(catalog, uuid)
    local photo, d = Photos.find(catalog, uuid)
    if not photo then return nil, d end
    local missing = Photos.missing(catalog, photo)
    if missing then return nil, missing end
    local path, format
    catalog:withReadAccessDo(function()
        path, format = photo:getRawMetadata("path"), photo:getRawMetadata("fileFormat")
    end)
    return photo, d, format, path
end

function EditIn.info(payload)
    local photo, d, format, path = find(LrApplication.activeCatalog(), payload.photo_uuid)
    if not photo then return nil, d end
    local editors, invalid = EditIn.parse(LrPrefs.prefsForPlugin()[EditIn.KEY])
    for _, e in ipairs(editors) do e.exists = LrFileUtils.exists(e.path) == "file" end
    return { editors = editors, invalid = invalid, photo = { path = path, file_format = format, filename = LrPathUtils.leafName(path), copy_name = d.copy_name } }
end

local RAW = { RAW = true, DNG = true }

function EditIn.photoshop(payload)
    local catalog = LrApplication.activeCatalog()
    local photo, d, format = find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    if not RAW[format] then
        return nil, { code = "not_raw", recoverable = false, message = "Lightroom opens a dialog before it sends a " .. tostring(format) .. " to Photoshop; nothing was sent" }
    end
    if LrApplicationView.getCurrentModuleName() ~= "develop" or catalog:getTargetPhoto() ~= photo then
        return nil, { code = "target_mismatch", recoverable = true, message = "the photo is not the one open in Develop; nothing was sent to Photoshop" }
    end
    local ok, err = LrTasks.pcall(LrDevelopController.editInPhotoshop)
    if not ok then return nil, { code = "photoshop_failed", recoverable = false, message = "Edit in Photoshop: " .. tostring(err) } end
    return { status = "sent" }
end

return EditIn
