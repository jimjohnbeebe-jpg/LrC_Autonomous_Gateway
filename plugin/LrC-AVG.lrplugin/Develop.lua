-- Bridge commands that read and write the target photo's Develop settings (ARCHITECTURE section 3).
-- Each handler runs in its own task (Dispatch.lua) and returns a result table, or nil plus an error
-- table { code, message, recoverable } (PRD NFR-7).
--
-- Catalog rules (.claude\rules\03-lightroom.md):
--   * catalog:getTargetPhoto() is a yielding query and runs outside any read gate: nesting it
--     inside one deadlocks on Windows [upstream claim: vendor\automaat\plugin\LightroomMCP.lrplugin\HandlerSelection.lua:30-38].
--     findPhotoByUuid (Photos.lua) runs outside a gate too.
--   * getDevelopSettings() runs inside withReadAccessDo; writes run inside Locks.write (Gate.lua: a
--     write gate that waits up to 60 s for the catalog, and answers gate_busy when it stays held).
--   * Every applyDevelopSettings call passes a History name, and the name starts with "AVG " (PRD FR-4.4).
--   * Writes are read back and the read-back is returned, so the engine can verify them (Phase 0, P-12):
--     Lightroom silently ignored a malformed CameraProfile [handle: docs\reports\phase0\S5.md "Part 1 analysis"].
--   * Snapshots are applied by snapshotID [handle: docs\reports\phase0\S5.md "Part 2 analysis"] (P-05).
--   * apply_settings, create_snapshot and apply_snapshot are refused with ai_compute_pending while
--     Lightroom still computes an AI mask on the photo (Pending.lua, plugin 0.16.0, D16).
-- The engine validates settings against the canonical map before sending them
-- (engine\src\params\map.ts); this side does not second-guess key names.

local LrApplication = import 'LrApplication'
local LrApplicationView = import 'LrApplicationView'
local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local Locks = require 'Locks'
local Log = require 'Log'
local Needs = require 'Needs'
local Pending = require 'Pending'
local Photos = require 'Photos'

local Develop = {}

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- A raw Lightroom has not worked out yet (just imported) loses a write made in the second after it opens in Develop:
-- Lightroom then fills in the white balance and puts its own values over the write, 4 of 4 times, and 3 of the 4 had
-- first read back as written; written after the fill-in, 4 of 4 held [handle: docs\reports\phase11\DEVELOP-309.md
-- "Probe", LrC 16.1]. So a write to such a photo, while it is the one shown in Develop, waits for the fill-in.
-- Which settings say so comes from the engine in hello (engine\src\params\pipeline.ts LOAD_WATCH): no key is named here.
Develop.LOAD_WAIT_SECONDS = 8 -- the fill-in took 1 to 1.7 s in that test [same handle]; the margin is [inference]
local LOAD_POLL_SECONDS = 0.1
local loadWatch

function Develop.watchLoads(watch)
    local ok = type(watch) == "table" and type(watch.filled) == "table" and type(watch.profile) == "string"
    loadWatch = ok and watch or nil
end

-- Waits as above. Returns nil, or after LOAD_WAIT_SECONDS an error table.
local function stillLoading(catalog, photo)
    if not loadWatch then return nil end
    local function loading()
        if not Develop.shows(catalog, photo) then return false end
        local s = Develop.readSettings(catalog, photo) or {}
        for _, key in ipairs(loadWatch.filled) do
            if type(s[key]) == "number" and s[key] ~= loadWatch.unset then return false end
        end
        return type(s[loadWatch.profile]) == "string" and s[loadWatch.profile] ~= loadWatch.rendered
    end
    local t0 = LrDate.currentTime()
    while loading() do
        if LrDate.currentTime() - t0 >= Develop.LOAD_WAIT_SECONDS then
            return { code = "photo_loading", recoverable = true, message = "Lightroom has not finished loading this raw in Develop after " ..
                Develop.LOAD_WAIT_SECONDS .. " s, and an edit made now could be lost, so nothing was written: wait until its Temp slider shows a value, then try again" }
        end
        LrTasks.sleep(LOAD_POLL_SECONDS)
    end
    local waited = LrDate.currentTime() - t0
    if waited >= LOAD_POLL_SECONDS then Log.info(string.format("develop: waited %d ms for the raw to load", math.floor(waited * 1000))) end
    return nil
end

-- target(), then the AI-mask guard (Pending.lua) and the wait above, for a command that writes to the photo. A put-back
-- (put_back, or a snapshot applied) waits too but is never refused for it: the photo must stay restorable.
local function writeTarget(payload)
    local catalog, photo, uuid, err = Develop.target(payload)
    if err then return nil, nil, nil, err end
    local refused = Pending.refusal(catalog, photo, uuid)
    if refused then return nil, nil, nil, refused end
    local loading = stillLoading(catalog, photo)
    if loading and payload.put_back ~= true and payload.snapshot_id == nil then return nil, nil, nil, loading end
    return catalog, photo, uuid, nil
end

-- The photo a command acts on, and its uuid:
--   * payload.photo_uuid set (plugin 0.4.0, PHASE4_PLAN row 8): that photo, found by uuid and
--     checked against payload.expect (Photos.lua), selected or not; the selection is not touched.
--     S7 wrote to and exported a photo found this way without selecting it, and the selection did
--     not change [handle: docs\reports\phase4\S7.md Verdict 4]; on virtual copies only, so the same
--     on an original is [unverified].
--   * else the selected photo. With payload.target_uuid set, a different selected photo is refused,
--     so a change of selection can never redirect a write.
local function target(payload)
    local catalog = LrApplication.activeCatalog()
    if payload.photo_uuid ~= nil then
        if payload.target_uuid ~= nil then
            return nil, nil, nil, { code = "bad_request", recoverable = false,
                message = "name the photo with photo_uuid or target_uuid, not both" }
        end
        local photo, found = Photos.find(catalog, payload.photo_uuid, payload.expect)
        if not photo then return nil, nil, nil, found end
        return catalog, photo, found.uuid, nil
    end
    local photo = catalog:getTargetPhoto()
    if not photo then
        return nil, nil, nil, { code = "no_target_photo", message = "No photo is selected in Lightroom", recoverable = true }
    end
    local uuid
    catalog:withReadAccessDo(function() uuid = photo:getRawMetadata("uuid") end)
    if payload.target_uuid ~= nil and payload.target_uuid ~= uuid then
        return nil, nil, nil, { code = "target_mismatch", recoverable = true,
            message = "The selected photo (" .. tostring(uuid) .. ") is not the target (" .. tostring(payload.target_uuid) .. ")" }
    end
    return catalog, photo, uuid, nil
end
-- Preview.lua exports the same target photo; DevelopTools.lua (issue #214) writes with the same AI-mask guard.
Develop.target = target

local function readSettings(catalog, photo)
    local settings
    catalog:withReadAccessDo(function() settings = photo:getDevelopSettings() end)
    return settings
end
-- Presets.lua (issue #215) writes and reads back the same way; DevelopTools.lua (issue #214) reads settings.
Develop.writeTarget, Develop.readSettings = writeTarget, readSettings

local function findSnapshots(catalog, photo, field, value)
    local matches = {}
    catalog:withReadAccessDo(function()
        for _, s in ipairs(photo:getDevelopSnapshots() or {}) do
            if s[field] == value then matches[#matches + 1] = s end
        end
    end)
    return matches
end

-- Metadata keys from LR_SDK_NOTES "LrPhoto", plus lens and cameraModel (all 13 read in Phase 1 run 3
-- [handle: docs\reports\phase1\PHASE1.md "Numbers", metadata keys refused 0 of 13]), plus rating,
-- pickStatus and colorNameForLabel for MCP_TOOLS' rating / pick / label (Phase 2) [unverified until
-- npm run phase2:check reads them]. A key the SDK rejects is listed in metadata_errors instead of
-- failing the whole command. Each read is guarded
-- with LrTasks.pcall, because a plain pcall around them raised "Yielding is not allowed within a C
-- or metamethod call" for all 13 keys in Jim's Phase 1 runs 1-2
-- [handle: docs\reports\phase1\P1\p1_check_2026-09-26T20-28-20-636Z.json photo.metadata_errors].
-- The reads stay inside the read gate: the same calls, unwrapped and inside withReadAccessDo, ran on
-- LrC 15.5.1 without a hang in spikes S5 and S6 [handle: plugin\spikes\S5.lrplugin\S5Common.lua:77-88,
-- whose recorder files hold file_format "RAW"; plugin\spikes\S6.lrplugin\S6Run.lua:36-41] and for the
-- uuid in runs 1-2. That is also the Automaat pattern rule 03 names (HandlerMetadata.lua:55-72). Rule
-- 03's deadlock warning is about catalog queries such as getTargetPhoto, which stay outside (target()).
-- croppedDimensions ({ width, height }) is the size after a Lightroom crop, and the full size when
-- uncropped; width and height stay at the full size after a crop [handle: docs\reports\phase4\S7.md
-- Verdict 3; S7\s7_run_2026-09-27T12-53-05.json crop.master_size, crop.size_after_crop]. The engine's
-- region preview takes the photo's size from it (engine\src\mcp\tools-context.ts photoSize).
-- gps (plugin 0.21.0, issue #139): the table as getRawMetadata returns it [handle: Photos.lua Photos.position,
-- the LrPhoto page], nil for none [inference]; its shape here is [unverified] until Jim's chat.
local RAW_KEYS = {
    path = "path", file_format = "fileFormat", is_virtual_copy = "isVirtualCopy",
    iso = "isoSpeedRating", shutter = "shutterSpeed", aperture = "aperture", focal_length = "focalLength",
    width = "width", height = "height", cropped_dimensions = "croppedDimensions",
    rating = "rating", pick = "pickStatus", label = "colorNameForLabel", gps = "gps",
    gps_altitude = "gpsAltitude", gps_direction = "gpsImgDirection", -- issue #352
    capture_seconds = "dateTimeOriginal", -- Metadata.lua says how it counts; nil for a photo without one
}
local FORMATTED_KEYS = { filename = "fileName", copy_name = "copyName", lens = "lens", camera = "cameraModel" }

function Develop.getContext(payload)
    local catalog, photo, uuid, err = target(payload)
    if err then return nil, err end
    local ctx = { uuid = uuid, local_id = photo.localIdentifier, lrc_version = LrApplication.versionString() }
    local errors = {}
    catalog:withReadAccessDo(function()
        for field, key in pairs(RAW_KEYS) do
            local ok, value = LrTasks.pcall(photo.getRawMetadata, photo, key)
            if ok then ctx[field] = value else errors[#errors + 1] = key .. ": " .. tostring(value) end
        end
        for field, key in pairs(FORMATTED_KEYS) do
            local ok, value = LrTasks.pcall(photo.getFormattedMetadata, photo, key)
            if ok then ctx[field] = value else errors[#errors + 1] = key .. ": " .. tostring(value) end
        end
        -- Plugin 0.19.0: smartPreviewInfo is "empty" when the photo has no smart preview [handle: https://lrc.mcor.dev/modules/LrPhoto.html, read 2026-10-09].
        local ok, info = LrTasks.pcall(photo.getRawMetadata, photo, "smartPreviewInfo")
        if not ok then errors[#errors + 1] = "smartPreviewInfo: " .. tostring(info)
        elseif type(info) == "table" then ctx.smart_preview = next(info) ~= nil end
    end)
    if #errors > 0 then ctx.metadata_errors = errors end
    if ctx.label ~= nil then ctx.label = Photos.labelName(ctx.label) end
    -- Plugin 0.19.0 (Photos.available): `available` false for a missing original, absent when it could not
    -- be read. Plugin 0.19.1: its two signals as well, sdk_available and file_exists.
    local available, availabilityError, signals = Photos.available(catalog, photo)
    ctx.available = available
    ctx.availability_error = availabilityError
    ctx.sdk_available = signals.sdk_available
    ctx.file_exists = signals.file_exists
    ctx.record_history = Photos.recordsHistory(catalog) -- issue #362
    ctx.edit_protected = Locks.isLocked(photo) or nil -- issue #403
    Log.info(string.format("get_context: photo %s (%s)", tostring(uuid), tostring(ctx.filename))) -- issue #324: which photo it was
    return ctx
end

function Develop.getSettings(payload)
    local catalog, photo, uuid, err = target(payload)
    if err then return nil, err end
    return { uuid = uuid, settings = readSettings(catalog, photo) }
end

-- `apply`: the SDK write, called inside the gate with (catalog, photo, historyName).
local function writeSettings(payload, apply)
    if type(payload.settings) ~= "table" or next(payload.settings) == nil then
        return fail("bad_request", "settings must be a non-empty object")
    end
    local historyName = payload.history_name
    if type(historyName) ~= "string" or historyName:sub(1, 4) ~= "AVG " then
        return fail("bad_request", "history_name must start with 'AVG ' (PRD FR-4.4)")
    end
    local tCommand = LrDate.currentTime()
    local catalog, photo, uuid, err = writeTarget(payload)
    if err then return nil, err end
    -- Snapshots stay allowed, and so does a write with put_back (values the photo held before: a probe's
    -- or a pass's revert), so a photo whose original went missing mid-edit can still be put back.
    local missing = payload.put_back ~= true and Photos.missing(catalog, photo)
    if missing then return nil, missing end
    local t0 = LrDate.currentTime()
    local gated, busy = Locks.write(catalog, photo, historyName, function()
        apply(catalog, photo, historyName)
    end, payload.put_back == true)
    if not gated then return nil, busy end
    local t1 = LrDate.currentTime()
    local readBack = readSettings(catalog, photo)
    local t2 = LrDate.currentTime()
    -- apply_ms: the write gate; read_ms: the read-back; command_ms: this whole handler (target check
    -- included). PHASE1.md "Consequences" asks for the write command's own duration.
    return { uuid = uuid, apply_ms = (t1 - t0) * 1000, read_ms = (t2 - t1) * 1000, command_ms = (t2 - tCommand) * 1000,
        read_back = readBack }
end

function Develop.applySettings(payload)
    return writeSettings(payload, function(_, photo, name) photo:applyDevelopSettings(payload.settings, name) end)
end

-- apply_settings_ai (issue #274): the same write through catalog:applyDevelopSettings with AI updates on, which returns
-- once the AI masks written are computed for this photo; its masks are replaced by those in `settings` [handle:
-- docs\reports\phase11\BATCH-347.md "Observed", question 1]. The checks come before a photo is looked at: the engine
-- sends empty settings first to learn whether this plugin and Lightroom can (engine\src\sync\masks.ts requireAiWrite).
function Develop.applySettingsAi(payload)
    local ok, err = Needs.check("Copying AI masks to other photos", "16.0", "catalog:", LrApplication.activeCatalog(), { "applyDevelopSettings" })
    if not ok then return nil, err end
    return writeSettings(payload, function(catalog, photo, name)
        catalog:applyDevelopSettings({ photo }, payload.settings, name, false, true, name)
    end)
end

function Develop.createSnapshot(payload)
    local name = payload.name
    if type(name) ~= "string" or name:sub(1, 4) ~= "AVG " then
        return fail("bad_request", "name must start with 'AVG '")
    end
    local catalog, photo, uuid, err = writeTarget(payload)
    if err then return nil, err end
    local created
    local gated, busy = Locks.write(catalog, photo, "AVG snapshot", function()
        created = photo:createDevelopSnapshot(name, true)
    end)
    if not gated then return nil, busy end
    -- createDevelopSnapshot returned true in S5 [handle: docs\reports\phase0\S5.md "Part 2 analysis"].
    if created ~= true then return fail("snapshot_failed", "createDevelopSnapshot returned " .. tostring(created)) end
    local matches = findSnapshots(catalog, photo, "name", name)
    local snap = matches[#matches]
    if not snap then return fail("snapshot_failed", "the new snapshot was not found by name") end
    return { uuid = uuid, snapshot_id = snap.snapshotID, id_global = snap.id_global, name = name, same_name_count = #matches }
end

-- applyDevelopSnapshot does nothing while Lightroom is in Library [inference]: in Jim's Phase 7 check
-- run 2 the applies with Develop logged around them worked, and those after Library was logged left
-- the photo as it was (E5's revert answered in 3.9 ms with 6 settings differing) [handle:
-- docs\reports\phase7\snapshot-library\timeline.txt]. So Lightroom goes to Develop first and stays
-- there (fix/snapshot-develop, decisions D1 A, D2 A [stated: Jim, 2026-10-07, "go with
-- recommendations"]). switchToModule and getCurrentModuleName are from the SDK reference [handle:
-- https://lrc.mcor.dev/modules/LrApplicationView.html, read 2026-10-03]; MaskProbe.lua switches the
-- same way. The wait is checked against a fake SDK [handle: docs\reports\phase7\snapshot-library\smoke.txt];
-- in Lightroom it is [unverified] until Jim's re-run of E5 and C1, and the apply on a photo Develop
-- does not show stays [unverified]. Runs in a task, outside any gate. Returns nil, or an error table.
Develop.MODULE_WAIT_SECONDS = 5
local MODULE_POLL_SECONDS = 0.25

local function moduleName()
    local ok, name = LrTasks.pcall(LrApplicationView.getCurrentModuleName)
    return ok and name or nil
end

-- Whether `photo` is the one shown in Develop.
function Develop.shows(catalog, photo)
    return moduleName() == "develop" and catalog:getTargetPhoto() == photo
end

function Develop.toDevelop()
    local before = moduleName()
    if before == "develop" then return nil end
    LrTasks.pcall(LrApplicationView.switchToModule, "develop")
    local t0 = LrDate.currentTime()
    while moduleName() ~= "develop" do
        if LrDate.currentTime() - t0 >= Develop.MODULE_WAIT_SECONDS then
            Log.info("develop: Lightroom stayed in " .. tostring(moduleName()) .. ", not switched to develop")
            return { code = "not_in_develop", recoverable = true,
                message = "Lightroom did not switch to Develop, and a snapshot only applies there: press D in Lightroom, then try again" }
        end
        LrTasks.sleep(MODULE_POLL_SECONDS)
    end
    Log.info(string.format("develop: switched from %s to develop in %d ms", tostring(before), math.floor((LrDate.currentTime() - t0) * 1000)))
    return nil
end

function Develop.applySnapshot(payload)
    local id = payload.snapshot_id
    if type(id) ~= "string" or id == "" then return fail("bad_request", "snapshot_id must be a non-empty string") end
    -- First: the switch can wait, and the target and AI-mask checks (writeTarget) run after it (Greptile, PR #93).
    local notDevelop = Develop.toDevelop()
    if notDevelop then return nil, notDevelop end
    local catalog, photo, uuid, err = writeTarget(payload)
    if err then return nil, err end
    if #findSnapshots(catalog, photo, "snapshotID", id) == 0 then
        return fail("unknown_snapshot", "the target photo has no snapshot with id " .. id)
    end
    local gated, busy = Locks.write(catalog, photo, "AVG restore snapshot", function()
        photo:applyDevelopSnapshot(id)
    end, payload.put_back == true)
    if not gated then return nil, busy end
    return { uuid = uuid, read_back = readSettings(catalog, photo) }
end

return Develop
