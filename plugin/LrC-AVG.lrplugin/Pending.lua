-- AI masks Lightroom is still computing, and the guard every write to their photo passes (GitHub issue #59,
-- PR C step 2d, plugin 0.16.0). Jim's D16 [stated: Jim, 2026-10-04, "Yes: revert after restart
-- (Recommended)"]: nothing writes to a photo while an AI mask this Lightroom was asked to compute
-- (update_ai_settings, Masks.lua) has neither its digest nor an ErrorReason other than 0. The update's own
-- record says "done" before that: digests appeared 0.3-0.5 s after updateAISettings returned [handle:
-- docs\reports\phase6\masks-capture\capture3-check.json steps `4_*`], so the guard reads the photo's table.
-- In capture 5's row E a put-back went through after Lightroom's gate was free again, the catalog read back
-- equal, yet Lightroom's screen kept the edit until a restart [stated: Jim, 2026-10-04]; that writing under
-- the running computation caused it is [inference].
--   - Pending.start (Masks.lua, at update_ai_settings): the photo's record { request_id, watch, since }.
--     `watch` comes from the engine (engine\src\params\mask-ops.ts aiWatch): the entries' CorrectionIDs and
--     the field names to read, so no SDK key is written here (rule 03). Without one, nothing is guarded.
--   - Pending.refusal (Develop.lua apply_settings, apply_snapshot, create_snapshot; Masks.lua
--     create_ai_mask_dc; HudClick.lua Put back): in the command's own task, before its write gate, the table
--     read; while an entry listed has neither result the write is refused with ai_compute_pending; once the
--     read shows every result (or the entry is gone), the record is cleared and the write goes ahead.
--   - `watch.hold` (lr_update_ai_settings, issue #309): an out-of-date mask already has its digest, so writes are
--     also refused while the update's own record says started or running, and for DONE_HOLD_SECONDS after done;
--     `ids` may then be empty. Whether Lightroom still computes such a mask after that is [unverified].
--   - Pending.clear: an update Lightroom reported failed, or dropped (abandoned), computes nothing.
--   - Pending.clearPhoto (bridge command clear_pending_ai, plugin 0.20.0): the engine abandoned the session.
--   - Pending.refusal also asks Lightroom (plugin, issue #350): photo:isAvailableForEditing() "returns false if the image
--     is locked for a background operation", first in 15.3 [handle: API Reference\modules\LrPhoto.html
--     isAvailableForEditing, SDK 16.1]. Only an answer of exactly false refuses (photo_locked); a call that is absent,
--     raises or answers anything else changes nothing. It runs in the command's task, outside any gate. It was
--     false while a new AI mask computed and during Denoise, and true in the DONE_HOLD_SECONDS above, so the guard above
--     stays [handle: docs\reports\phase11\AI-STATUS-350.md "Observed"].
-- The records live on _G (rule 03: they survive a Reload Plug-in running this module again). A Lightroom
-- restart starts a new Lua state, so they are gone and writes go ahead [inference: _G is per Lua state;
-- whether disabling and enabling the plugin also starts one is [unverified]]. Bridge.lua's hello carries
-- that state's start time (process_started_at), by which the engine tells a restart.

local LrTasks = import 'LrTasks'

local Pending = {}

_G.LrCAVG_PendingAi = _G.LrCAVG_PendingAi or {}
local records = _G.LrCAVG_PendingAi

Pending.REFUSED = { code = "ai_compute_pending", recoverable = false,
    message = "Lightroom is still computing an AI mask on this photo: wait, or restart Lightroom" }

Pending.LOCKED = { code = "photo_locked", recoverable = true,
    message = "Lightroom is running a background operation on this photo (it is locked for editing), so nothing was written: wait for it to finish, then try again" }

-- The engine's settleMs (session\ai-timings.ts).
local DONE_HOLD_SECONDS = 2

local FIELDS = { "table", "id", "masks", "digest", "error" }
-- Plugin 0.21.0 (GitHub issue #131): the field and the value that tell an AI part (engine\src\params\mask-ops.ts
-- aiWatch), as an AI part may be any part of a combined mask. A watch without them (an engine before 0.30.0)
-- has its first part read, as before.
local AI_FIELDS = { "what", "image" }

-- `w` as the engine sends it, or nil when it is not one.
local function checked(w)
    if type(w) ~= "table" or type(w.ids) ~= "table" or (#w.ids == 0 and w.hold ~= true) then return nil end
    for _, id in ipairs(w.ids) do
        if type(id) ~= "string" then return nil end
    end
    for _, f in ipairs(FIELDS) do
        if type(w[f]) ~= "string" or w[f] == "" then return nil end
    end
    for _, f in ipairs(AI_FIELDS) do
        if w[f] ~= nil and (type(w[f]) ~= "string" or w[f] == "") then return nil end
    end
    return w
end

-- Records the update of photo `uuid`; the ids of a record still there are kept with the new ones. Returns
-- the record, or nil when `watch` is missing or malformed (then nothing is guarded). `update`: Masks.lua's own
-- record of this update, whose state it changes as the update runs.
function Pending.start(uuid, requestId, watch, update)
    local w = checked(watch)
    if not w then return nil end
    local old = records[uuid]
    if old then
        for _, id in ipairs(old.watch.ids) do w.ids[#w.ids + 1] = id end
    end
    local rec = { request_id = requestId, watch = w, update = update, since = os.date("!%Y-%m-%dT%H:%M:%SZ") }
    records[uuid] = rec
    return rec
end

-- Forget the record `rec` of photo `uuid`, unless a newer update replaced it.
function Pending.clear(uuid, rec)
    if rec ~= nil and records[uuid] == rec then records[uuid] = nil end
end

-- A component that shows Lightroom's answer: its digest, or an ErrorReason other than 0 (as the engine's
-- params\mask-table.ts computed and aiError read them).
local function answered(c, w)
    local d = c[w.digest]
    if type(d) == "string" and d ~= "" then return true end
    local e = tonumber(c[w.error] or 0)
    return e ~= nil and e ~= 0
end

-- Whether part `i`, `c`, is one the guard waits for: an AI part (its `what` field is `image`), or the first
-- part when the watch does not say how to tell one.
local function isAi(c, i, w)
    if w.what and w.image then return c[w.what] == w.image end
    return i == 1
end

-- True while an entry the record lists still waits: an AI part of it (any part, as the engine reads them,
-- params\mask-combine.ts aiPart) without an answer. An entry no longer in the table waits for nothing.
local function computing(settings, w)
    local wanted = {}
    for _, id in ipairs(w.ids) do wanted[id] = true end
    local entries = type(settings) == "table" and settings[w.table]
    if type(entries) ~= "table" then return false end
    for _, e in ipairs(entries) do
        local parts = type(e) == "table" and wanted[e[w.id]] and e[w.masks]
        if type(parts) == "table" then
            for i, c in ipairs(parts) do
                if type(c) == "table" and isAi(c, i, w) and not answered(c, w) then return true end
            end
        end
    end
    return false
end

-- How many AI parts of the photo's masks have no result yet, and how many an ErrorReason (Audit.lua): `w` is a watch
-- whose ids are not looked at. An entry's top-level parts, as the engine reads them (params\mask-combine.ts aiPart).
function Pending.aiParts(settings, w)
    local pending, failed = 0, 0
    local entries = settings[w.table]
    for _, e in ipairs(type(entries) == "table" and entries or {}) do
        local parts = type(e) == "table" and e[w.masks]
        for _, c in ipairs(type(parts) == "table" and parts or {}) do
            if type(c) == "table" and c[w.what] == w.image then
                if not answered(c, w) then pending = pending + 1
                elseif (tonumber(c[w.error] or 0) or 0) ~= 0 then failed = failed + 1 end
            end
        end
    end
    return pending, failed
end

-- clear_pending_ai (plugin 0.20.0, GitHub issue #124): the engine abandoned the session (engine\src\session\
-- abandon.ts), so the photo's record is dropped and writes to it go ahead again, before Lightroom answers or
-- restarts. No SDK call: the records are this module's table. `cleared` says whether there was one.
function Pending.clearPhoto(payload)
    local uuid = type(payload) == "table" and payload.photo_uuid
    if type(uuid) ~= "string" or uuid == "" then
        return nil, { code = "bad_request", message = "photo_uuid must be a non-empty string", recoverable = false }
    end
    local had = records[uuid] ~= nil
    records[uuid] = nil
    return { photo_uuid = uuid, cleared = had }
end

-- Whether the update `u` is running, or was done too recently to trust what the table shows.
local function running(u)
    if type(u) ~= "table" then return false end
    if u.state == "started" or u.state == "running" then return true end
    return u.state == "done" and u.done_at ~= nil and os.time() - u.done_at < DONE_HOLD_SECONDS
end

-- Whether Lightroom says the photo is locked (issue #350; the header).
local function locked(photo)
    local ok, available = LrTasks.pcall(function() return photo:isAvailableForEditing() end)
    return ok and available == false
end

-- Runs in the write's task, before its gate. nil when the write may go ahead, else the error table.
function Pending.refusal(catalog, photo, uuid)
    local rec = records[uuid]
    if rec then
        if rec.watch.hold and running(rec.update) then return Pending.REFUSED end
        local settings
        catalog:withReadAccessDo(function() settings = photo:getDevelopSettings() end)
        if computing(settings, rec.watch) then return Pending.REFUSED end
        Pending.clear(uuid, rec)
    end
    if locked(photo) then return Pending.LOCKED end
    return nil
end

return Pending
