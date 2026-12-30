-- Photo locks (GitHub issue #403). A photo whose "AI edits" field (MetadataDefinition.lua) says Locked is read-only for
-- LrC-AVG. Decided by Jim, 2026-12-27: the AI can lock a photo; only the user can unlock it, in Lightroom's Metadata
-- panel [stated: issue #403].
--
--   * Dispatch.lua asks Locks.refusal before every command's handler. A command is let through on a locked photo only
--     when it is in EXEMPT: it reads, it changes ratings, keywords or other metadata, or it never touches a photo.
--     Any other name is checked, so a command added later is checked until someone lists it
--     (engine\tests\photo-locks.test.ts fails while a command is in neither list).
--   * A photo is the one the payload names (photo_uuid, target_uuid, photo_uuids), else the selected one, as
--     Develop.lua target() reads it. With several, one locked photo refuses them all (remove_photos).
--   * A command waits: for Develop, a raw to load, a snapshot, the write gate. So each handler asks again right before it
--     changes the photo: Locks.write in place of Gate.write, Locks.late before a call that takes no gate.
--   * `put_back = true` lets apply_settings, apply_snapshot, delete_snapshot and mask_controller through: the engine sends it only when it
--     takes its own change back, so an edit during which the user locked the photo can still be reverted.
--   * Locks.lock writes the lock with withPrivateWriteAccessDo, which does "not ... add the operation to the undo stack"
--     [handle: https://lrc.mcor.dev/modules/LrCatalog.html withPrivateWriteAccessDo, read 2026-12-28].
--     Probe P8 saw Undo pass over a field written so, and take back one written in the normal gate; it used another field
--     of the plugin's [handle: docs\reports\phase11\PHOTO-LOCKS-403.md "Probe P8"].
--   * Locks.keep runs Lightroom's Undo, which may be about any photo. When it changed a locked photo's settings, it runs
--     Redo and says so; then it locks again whatever the undo unlocked. That a lock set in the panel is an Undo step is
--     [inference].
--   * Locks.release takes the lock off a virtual copy LrC-AVG has just made, and nothing else calls it: custom fields
--     "get copied into the virtual copy when it is created" [community: johnrellis,
--     https://community.adobe.com/questions-675/prevent-custom-plugin-metadata-fields-from-being-copied-when-creating-virtual-copy-981189].
--     No bridge command reaches it for a photo that was there before.
--
-- A lock that cannot be read refuses the change (lock_unreadable). Not covered: what the user does in Lightroom.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Log = require 'Log'

local Locks = {}

Locks.FIELD = "editLock"
Locks.LOCKED = "locked"

-- The one text of the unlock steps; the engine's copy (engine\src\mcp\errors.ts UNLOCK_STEPS) is held to it by a test.
Locks.STEPS = "To unlock: in Lightroom's Library, select the photo. In the Metadata panel, choose LrC-AVG in the menu at the top left, then set AI edits to Allowed."

local function set(names)
    local s = {}
    for name in names:gmatch("%S+") do s[name] = true end
    return s
end

Locks.CHECKED = set [[
    apply_settings apply_settings_ai create_snapshot apply_snapshot delete_snapshot update_ai_settings create_ai_mask_dc
    delete_empty_masks mask_controller apply_denoise apply_auto reset_develop set_process_version set_develop_settings
    set_approved_settings set_lens_blur set_reflection_removal set_enhance remove_people edit_point_colors edit_spot act_on_spot undo_last_step
    redo_last_step set_upright_guides remove_photos apply_preset rotate_photo batch_probe enhance_probe parity_probe
]]

Locks.EXEMPT = set [[
    hello ping get_context get_settings export_preview thumbnail_preview export_photo smart_preview select_photo
    get_selection get_active_sources hold_view release_view search_photos list_collections list_keywords get_metadata
    collection_photos get_prefs ai_status list_spots get_develop_range list_snapshots list_presets get_preset
    list_metadata_presets keyword_synonyms get_collection list_folders keyword_subtree get_plugin_metadata
    get_catalog_info catalog_guard get_publish_status publish_info publish_now audit_photos write_status probe_write_gate
    create_virtual_copies copy_photo import_photo create_checkpoint edit_in_info edit_in_photoshop
    set_rating set_keywords replace_keywords set_gps set_flag set_iptc set_color_label fill_mark apply_metadata_preset
    create_metadata_preset set_keyword_synonyms rename_keyword set_plugin_metadata lock_photo
    edit_keyword undo_marks mark_unmarked show_photos quick_collection_photos
    set_view_filter get_filmstrip
    create_collection create_smart_collection delete_collection edit_collection delete_collection_set
    hud_update hud_deck clear_pending_ai
]]

local PUT_BACK = set "apply_settings apply_snapshot delete_snapshot mask_controller"

-- Whether `photo` is locked: true or false, or nil plus the error. Runs in a task, in no gate [handle: PluginMetadata.lua
-- header, getPropertyForPlugin].
function Locks.isLocked(photo)
    local ok, value = LrTasks.pcall(function()
        return photo.getPropertyForPlugin and photo:getPropertyForPlugin(_PLUGIN, Locks.FIELD)
    end)
    if not ok then return nil, tostring(value) end
    return value == Locks.LOCKED
end

-- { [photo] = true } for the locked ones of `photos`, with one batch read outside any gate, or photo by photo when that fails.
function Locks.among(catalog, photos)
    local out = {}
    local ok, rows = LrTasks.pcall(function() return catalog:batchGetPropertyForPlugin(photos, _PLUGIN, { Locks.FIELD }) end)
    if ok and type(rows) == "table" then
        for _, photo in ipairs(photos) do
            if (rows[photo] or {})[Locks.FIELD] == Locks.LOCKED then out[photo] = true end
        end
        return out
    end
    for i, photo in ipairs(photos) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        if Locks.isLocked(photo) then out[photo] = true end
    end
    return out
end

-- "file" or "file (copy name)", for the messages.
local function nameOf(catalog, photo)
    local name, copy
    catalog:withReadAccessDo(function()
        local okName, n = LrTasks.pcall(function() return photo:getFormattedMetadata("fileName") end)
        local okCopy, c = LrTasks.pcall(function() return photo:getFormattedMetadata("copyName") end)
        name, copy = okName and n or nil, okCopy and c or nil
    end)
    name = type(name) == "string" and name or "This photo"
    if type(copy) == "string" and copy ~= "" then return name .. " (" .. copy .. ")" end
    return name
end

local function uuidsIn(payload)
    if type(payload.photo_uuids) == "table" then return payload.photo_uuids end
    local uuid = payload.photo_uuid or payload.target_uuid
    if uuid ~= nil then return { uuid } end
    return nil
end

-- The photos a command would change. One it cannot find is the handler's to answer.
local function photosOf(catalog, name, payload)
    local uuids = uuidsIn(payload)
    if not uuids then
        -- Lightroom's Undo and Redo are not about the selected photo; Locks.keep holds the locks through them.
        if name == "undo_last_step" or name == "redo_last_step" then return {} end
        return { catalog:getTargetPhoto() }
    end
    local out = {}
    for i, uuid in ipairs(uuids) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local ok, photo = LrTasks.pcall(function() return type(uuid) == "string" and catalog:findPhotoByUuid(uuid) or nil end)
        if ok and photo then out[#out + 1] = photo end
    end
    return out
end

-- mask_controller with none of the three it writes (MaskControl.lua header) only reads: lr_list_masks' live_mask_id.
local function onlyReads(name, payload)
    return name == "mask_controller" and payload.curves == nil and payload.values == nil and payload.swatches == nil
end

-- The names of `held`, five at most, with "is" or "are".
local function named(catalog, held)
    local names = {}
    for i = 1, math.min(#held, 5) do names[i] = nameOf(catalog, held[i]) end
    local more = #held > 5 and (" and " .. (#held - 5) .. " more") or ""
    return table.concat(names, ", ") .. more .. (#held == 1 and " is" or " are")
end

-- The error when one of `photos` is locked, or cannot be read, now; else nil. In a task, outside any gate.
function Locks.late(catalog, photos)
    local held = {}
    for _, photo in ipairs(photos) do
        local locked, err = Locks.isLocked(photo)
        if locked == nil then
            return { code = "lock_unreadable", recoverable = true,
                message = "LrC-AVG could not read whether this photo is locked against AI edits, so nothing was changed: " .. err }
        end
        if locked then held[#held + 1] = photo end
    end
    if #held == 0 then return nil end
    return { code = "edit_protected", recoverable = false,
        message = named(catalog, held) .. " locked against AI edits, so nothing was changed. The AI cannot unlock a photo: only the user can. " .. Locks.STEPS ..
            " To try another edit and keep this one as it is, edit a new virtual copy (lr_create_virtual_copies)." }
end

-- Why `name` may not run with `payload`, or nil.
function Locks.refusal(name, payload)
    if Locks.EXEMPT[name] or (PUT_BACK[name] and payload.put_back == true) or onlyReads(name, payload) then return nil end
    local catalog = LrApplication.activeCatalog()
    return Locks.late(catalog, photosOf(catalog, name, payload))
end

-- Gate.write for a change to `photo`, refused when the user locked it since the command came: read before the gate, and
-- again inside it, since the wait for it can be long. A read that fails inside the gate lets the write through, as the one
-- just before did not fail; getPropertyForPlugin "no longer needs to be" in a gate [handle: PluginMetadata.lua header],
-- so that it may be in one is [inference]. `putBack`: the engine takes its own change back.
function Locks.write(catalog, photo, name, fn, putBack, seconds)
    if putBack then return Gate.write(catalog, name, fn, seconds) end
    local refused = Locks.late(catalog, { photo })
    if refused then return nil, refused end
    local locked = false
    local status, busy = Gate.write(catalog, name, function()
        locked = Locks.isLocked(photo) == true
        if not locked then fn() end
    end, seconds)
    if locked then return nil, Locks.late(catalog, { photo }) or { code = "edit_protected", recoverable = false, message = "The photo was locked against AI edits just now, so nothing was changed." } end
    return status, busy
end

-- Writes the lock (`value` LOCKED) or takes it off (nil) in one private gate. Returns an error text, or nil.
local function write(catalog, photos, value)
    local ok, err = LrTasks.pcall(function()
        local gated, busy = Gate.private(catalog, "AVG lock photos", function()
            for _, photo in ipairs(photos) do photo:setPropertyForPlugin(_PLUGIN, Locks.FIELD, value) end
        end)
        if not gated then error(busy.message, 0) end
    end)
    if not ok then return tostring(err) end
    return nil
end

-- Locks one photo. Returns whether it was locked before, whether it is now, and an error text for either write or read.
function Locks.lock(catalog, photo)
    local before, readErr = Locks.isLocked(photo)
    if before == nil then return nil, nil, nil, readErr end
    local writeErr = not before and write(catalog, { photo }, Locks.LOCKED) or nil
    local after, afterErr = Locks.isLocked(photo)
    return before, after, writeErr, afterErr
end

-- How long after the copy, or after the undo, the field is read again [inference: the figure].
local SETTLE_SECONDS = 0.5

-- `copy` is a virtual copy of `source` that createVirtualCopies has just returned. Returns whether it is still
-- locked, and whether a lock was taken off it.
function Locks.release(catalog, source, copy)
    if not Locks.isLocked(source) and not Locks.isLocked(copy) then return false end
    for _ = 1, 2 do
        local err = write(catalog, { copy }, nil)
        if err then Log.warn("locks: the new copy's lock: " .. err) end
        LrTasks.sleep(SETTLE_SECONDS)
        if Locks.isLocked(copy) == false then return false, true end
    end
    Log.warn("locks: the new copy still reads as locked")
    return true
end

-- How many locked photos an undo is checked against: each is read before and after it. More refuse the undo [inference: the figure].
Locks.UNDO_MAX = 200
-- How long a locked photo's settings are looked at for a change by the undo, or by the redo after it [inference: the figure].
local LOOK_SECONDS, LOOK_EVERY = 2, 0.25

-- { [photo] = its Develop settings }, or nil plus an error text.
local function settingsOf(catalog, photos)
    local out = {}
    for i, photo in ipairs(photos) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local ok, err = LrTasks.pcall(function() catalog:withReadAccessDo(function() out[photo] = photo:getDevelopSettings() end) end)
        if not ok or type(out[photo]) ~= "table" then return nil, tostring(err or "no settings") end
    end
    return out
end

-- Reads `photos` until `done(changed)` or LOOK_SECONDS pass; `changed`: those whose settings are not as in `before`. A
-- reading that fails is passed over; when all fail, every photo counts as changed.
local function changedSince(catalog, photos, before, same, done)
    local changed = photos
    for _ = 0, LOOK_SECONDS / LOOK_EVERY do
        LrTasks.sleep(LOOK_EVERY)
        local now = settingsOf(catalog, photos)
        if now then
            changed = {}
            for _, photo in ipairs(photos) do if not same(before[photo], now[photo]) then changed[#changed + 1] = photo end end
            if done(changed) then break end
        end
    end
    return changed
end

-- How many readings in a row must be as before until a step counts as taken back: one alone could be followed by a late
-- change [inference: the figure].
local BACK_READINGS = 3

local function refuse(code, message) return nil, { code = code, message = message, recoverable = false } end

-- Runs `undo` so that no locked photo changes: when its settings did, `redo` brings them back. Then locks again each photo
-- the undo unlocked. `same`: DevelopTools.same. Returns what `undo` returned, its error, and how many were locked again;
-- or nil plus an error table. `word` "redo": the step is Lightroom's Redo and `redo` its Undo, for the messages.
function Locks.keep(catalog, undo, redo, same, word)
    word = word or "undo"
    local done_, back, code = word == "redo" and "redone" or "undone", word == "redo" and "Undo" or "Redo", word .. "_failed"
    local ok, found = LrTasks.pcall(function() return catalog:findPhotosWithProperty(_PLUGIN.id, Locks.FIELD) or {} end)
    if not ok then return refuse(code, "the locked photos could not be listed, so nothing was " .. done_ .. ": " .. tostring(found)) end
    local held = {}
    local locked = #found > 0 and Locks.among(catalog, found) or {}
    for _, photo in ipairs(found) do if locked[photo] then held[#held + 1] = photo end end
    if #held == 0 then
        local done, err = undo()
        return done, err, 0
    end
    if #held > Locks.UNDO_MAX then
        return refuse("edit_protected", #held .. " photos are locked against AI edits, too many to make sure that " .. word .. " changes none of them, so nothing was " .. done_ .. ". The user can " .. word .. " in Lightroom (Edit menu).")
    end
    local before, unread = settingsOf(catalog, held)
    if not before then return refuse(code, "a locked photo could not be read, so nothing was " .. done_ .. ": " .. unread) end
    local done, err = undo()
    local changed = done and changedSince(catalog, held, before, same, function(c) return #c > 0 end) or {}
    local still = changed
    if #changed > 0 then
        local okRedo, why = LrTasks.pcall(redo)
        if not okRedo then Log.warn("locks: " .. back .. ": " .. tostring(why)) end
        local as = 0
        still = changedSince(catalog, changed, before, same, function(c)
            as = #c == 0 and as + 1 or 0
            return as >= BACK_READINGS
        end)
    end
    LrTasks.sleep(SETTLE_SECONDS)
    local now, lost = Locks.among(catalog, held), {}
    for _, photo in ipairs(held) do if not now[photo] then lost[#lost + 1] = photo end end
    if #lost > 0 then
        local failed = write(catalog, lost, Locks.LOCKED)
        Log.info("locks: the " .. word .. " unlocked " .. #lost .. " photo(s); locked again" .. (failed and (" failed: " .. failed) or ""))
        if failed then return refuse(code, "the " .. word .. " took a lock off " .. #lost .. " photo(s) and locking them again failed: " .. failed) end
    end
    if #still > 0 then
        return refuse(code, "The step was an edit of a locked photo. The " .. word .. " changed it and " .. back .. " did not bring it back: " ..
            named(catalog, still) .. " not as before. Ask the user to look at the photo's History panel in Develop.")
    elseif #changed > 0 then
        return refuse("edit_protected", named(catalog, changed) .. " locked against AI edits, and the step was an edit of it, so the " .. word .. " was taken back and nothing is changed. " .. Locks.STEPS)
    end
    return done, err, #lost
end

return Locks
