-- Bridge commands for AI masks (GitHub issue #59; update_ai_settings plugin 0.11.0, create_ai_mask_dc 0.12.0). The engine writes masks as the
-- MaskGroupBasedCorrections table with apply_settings (Develop.lua); an AI mask written that way
-- computes after update_ai_settings, and when it does not, the engine falls back to
-- create_ai_mask_dc. No mask field name is written here (rule 03: key names come from a live
-- getDevelopSettings() dump; the engine's params\mask-table.ts holds them). Each handler runs in its
-- own task (Dispatch.lua) and returns a result table, or nil plus an error table
-- { code, message, recoverable } (PRD NFR-7). An SDK call this Lightroom lacks answers
-- feature_unavailable; nothing here raises on purpose. The masks captures' probe commands
-- (probe_masks_dc, probe_masks_calibrate, probe_masks_create) stay in git history (PR C step 1).
--
-- update_ai_settings { photo_uuid, expect?, request_id?, watch? }: photo:updateAISettings() on the photo
--   found by uuid (Photos.lua), in its own write gate. The SDK reference: "Updates AI Settings for this photo. Must
--   be called from within a catalog:withWriteAccessDo or catalog:withProlongedWriteAccessDo gate.
--   First supported in version 13.3" [handle: https://lrc.mcor.dev/modules/LrPhoto.html, read
--   2026-10-03]. It worked for this plugin, which declares LrSdkVersion 13.0, on LrC 15.6: an AI mask
--   added as a table entry computed after it, and Jim saw it cover the sky [handle: Jim's capture 1
--   run, 2026-10-03, docs\reports\phase6\masks-capture\check.json step 7_sky and answers]. Waiting for
--   the mask to compute is the engine's job, by reading get_settings.
--   Lightroom's "Update AI Settings Errors" dialog once opened inside this gate and held it until Jim
--   restarted Lightroom [stated: Jim's step-2 check, 2026-10-03, his screenshot]. Plugin 0.13.0 used an
--   asynchronous gate; with the catalog free it ran the update before it returned: "executed" after
--   11 306 ms [handle: docs\reports\phase6\masks-capture\capture4-check.json step `row2_vegetation`
--   `update`]. So from plugin 0.14.0 (PR C step 2c) the update runs in its own task, its gate inside it
--   (Gate.write, 5 s in the queue), and the command answers { uuid, status = "started", state } at once
--   [unverified until capture 5]. `request_id`, when the engine sends one, is kept on the record and
--   probe_write_gate echoes it, so the engine knows the record is its own request's.
--   `state` and the last update's record (_G, so it survives a reload of this module, rule 03) say what
--   the task did: started, running, done, failed (updateAISettings raised; the error is kept, not raised
--   on, so no Lightroom error dialog comes from this plugin), abandoned (the gate stayed held for 5 s and
--   the update did not run).
--   From plugin 0.16.0 (PR C step 2d, D16) the update also records the entries it computes (`watch`,
--   from the engine), and every write to the photo waits for their results (Pending.lua); an update
--   that failed or was abandoned computes nothing [inference], so its record is cleared. The answer's
--   `guarded` says whether a record was made. create_ai_mask_dc is refused while one is pending, as every
--   write is.
-- probe_write_gate {}: an empty write gate with a 0.5 s timeout: "executed" when the catalog is free,
--   "aborted" when another write holds it (such as a dialog inside the update's gate) [community: the
--   SDK reference above, LrCatalog withWriteAccessDo]; with the last update's record. Whether an empty
--   gate leaves an Undo entry is [unverified].
-- create_ai_mask_dc { target_uuid, subtype, wait_seconds? }: LrDevelopController on the selected photo
--   (MaskProbe.lua says how it is pinned to the target and bounded): Develop, Masking, then
--   createNewMask("aiSelection", subtype), and the mask ids getAllMasks lists that were not there
--   before it, waited for up to wait_seconds. In capture 1 and 2 a new mask showed after 0.9 s
--   (subject), 2.5 s (sky) and 4.0 s (background), and getAllMasks' ID is the table's CorrectionID
--   [handle: docs\reports\phase6\masks-capture\12_probe_dc.json wait_mask_sky, wait_mask_subject,
--   getAllMasks_after_sky; capture2-templates.json wait_mask_background]. It runs outside any write
--   gate (a gate around createNewMask reportedly rolls it back [community: issue #59 research]), so
--   the History step it makes carries Lightroom's own name [stated: Jim, 2026-10-03, "Accept for
--   fallback (Recommended)"]; what that name is [unverified]. After capture 2's create probe,
--   selectTool("loupe") left Masking open [handle: capture2-8_create_probe.json getSelectedTool_end
--   "masking"]. Opening Masking and the wait for the mask each have their own bound, so a slow module
--   switch does not eat the wait; the engine then reads the table for a mask that showed later.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Locks = require 'Locks'
local MaskProbe = require 'MaskProbe'
local Needs = require 'Needs'
local Pending = require 'Pending'
local Photos = require 'Photos'

local Masks = {}

local record, dc = MaskProbe.record, MaskProbe.dc
-- The "aiSelection" subtypes this route made in the captures (people and landscape made no mask in
-- capture 2 [handle: docs\reports\phase6\masks-capture\capture2-transcript.txt]); the names are the SDK
-- reference's [handle: https://lrc.mcor.dev/modules/LrDevelopController.html createNewMask, read 2026-10-03].
local SUBTYPES = { subject = true, sky = true, background = true }
local DEFAULT_WAIT_SECONDS = 12
-- Opening Masking takes up to ~7 s (MaskProbe.lua: Develop 5, settle 2); its bound. The wait for the
-- mask then gets its own bound, wait_seconds + 2. At most about 27 s together; the engine waits 35 s
-- for the answer (engine\src\session\ai-masks.ts DC_TIMEOUT_MS), so this stops first [inference].
local OPEN_SECONDS = 10
-- How long the update may wait in the gate's queue, and how long the probe waits for the gate.
local UPDATE_QUEUE_SECONDS = 5
local PROBE_SECONDS = 0.5

function Masks.updateAISettings(payload)
    local tCommand = LrDate.currentTime()
    local catalog = LrApplication.activeCatalog()
    local photo, found = Photos.find(catalog, payload.photo_uuid, payload.expect)
    if not photo then return nil, found end
    -- 13.3 is above LrSdkMinimumVersion 13.0, so the call is checked first [handle: API Reference\modules\LrPhoto.html:1308].
    local present, unavailable = Needs.check("Computing an AI mask", "13.3", "photo:", photo, { "updateAISettings" })
    if not present then return nil, unavailable end
    local rec = { uuid = found.uuid, state = "started", request_id = type(payload.request_id) == "string" and payload.request_id or nil }
    _G.AVG_LAST_AI_UPDATE = rec
    local guard = Pending.start(found.uuid, rec.request_id, payload.watch, rec)
    LrTasks.startAsyncTask(function()
        local ok, err = LrTasks.pcall(function()
            local gated, busy = Locks.write(catalog, photo, "AVG update AI masks", function()
                rec.state = "running"
                local okCall, e = LrTasks.pcall(function() photo:updateAISettings() end)
                rec.done_at = os.time()
                rec.state = okCall and "done" or "failed"
                if not okCall then rec.error = tostring(e) end
            end, false, UPDATE_QUEUE_SECONDS)
            if not gated then
                rec.state = "abandoned"
                if busy.code ~= "gate_busy" then rec.error = busy.message end
            end
        end)
        if not ok then rec.state, rec.error = "failed", tostring(err) end
        if rec.state == "failed" or rec.state == "abandoned" then Pending.clear(found.uuid, guard) end
    end)
    return { uuid = found.uuid, status = "started", state = rec.state, guarded = guard ~= nil, command_ms = (LrDate.currentTime() - tCommand) * 1000 }
end

function Masks.probeWriteGate()
    local t0 = LrDate.currentTime()
    local status = Gate.write(LrApplication.activeCatalog(), "AVG gate probe", function() end, PROBE_SECONDS)
    local u = _G.AVG_LAST_AI_UPDATE
    return { status = status or "aborted", ms = (LrDate.currentTime() - t0) * 1000,
        update = u and { uuid = u.uuid, request_id = u.request_id, state = u.state, error = u.error } or nil }
end

-- The ids getAllMasks lists now, as a set.
local function ids()
    local all, set = dc("getAllMasks"), {}
    if type(all) == "table" then
        for _, m in pairs(all) do
            if type(m) == "table" and m.ID ~= nil then set[m.ID] = true end
        end
    end
    return set
end

function Masks.createAiMaskDc(payload)
    local subtype = payload.subtype
    if type(subtype) ~= "string" or not SUBTYPES[subtype] then
        return nil, { code = "bad_request", message = "subtype must be one of subject, sky, background", recoverable = false }
    end
    local wait = payload.wait_seconds or DEFAULT_WAIT_SECONDS
    if type(wait) ~= "number" or wait < 1 or wait > 15 then
        return nil, { code = "bad_request", message = "wait_seconds must be 1-15", recoverable = false }
    end
    local ctx, err = MaskProbe.begin(payload, OPEN_SECONDS)
    if not ctx then return nil, err end
    local refused = Pending.refusal(ctx.catalog, ctx.photo, ctx.uuid)
    if refused then return nil, refused end
    MaskProbe.openMasking(ctx)
    local okIds, old = record(ctx, "mask_ids_before", ids)
    if not okIds or type(old) ~= "table" then old = {} end
    local late = Locks.late(ctx.catalog, { ctx.photo })
    if late then
        MaskProbe.finish(ctx)
        return nil, late
    end
    -- The create and its wait get their own bound, counted from now (record() stops at ctx.deadline).
    ctx.seconds = wait + 2
    ctx.deadline = LrDate.currentTime() + ctx.seconds
    record(ctx, "createNewMask_" .. subtype, function() return dc("createNewMask", "aiSelection", subtype) end)
    local fresh, waited = {}, 0
    record(ctx, "wait_new_mask", function()
        local found, ms = MaskProbe.waitFor(ctx, wait, function()
            local now = {}
            for id in pairs(ids()) do
                if not old[id] then now[#now + 1] = id end
            end
            return #now > 0 and now
        end)
        fresh, waited = found or {}, ms
        return { found = found ~= nil, waited_ms = ms }
    end)
    return MaskProbe.finish(ctx, { new_ids = fresh, waited_ms = waited })
end

return Masks
