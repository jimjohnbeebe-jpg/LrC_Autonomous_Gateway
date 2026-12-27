-- A SPIKE (GitHub issue #347), used only by `npm run batch:probe` (engine\src\devtools\batch-probe-cli.ts), on photos
-- that check imported into a throwaway catalog. No tool calls it. It makes one batch write by one of three routes
-- and answers how long Lightroom took and what it raised; the harness measures what was written.
--
-- batch_probe { route, photo_uuids, settings?, history_name, update_ai, replace_masks?, source_uuid? }:
--   "photo"   photo:applyDevelopSettings on each, one write gate per photo, as apply_settings writes (Develop.lua,
--             which lr_sync_series uses); with update_ai its 4th and 5th arguments are passed too.
--   "catalog" catalog:applyDevelopSettings on all in one write gate. withWriteAccessDo, not
--             withProlongedWriteAccessDo: the prolonged one asks the user to Proceed in a dialog and then blocks the
--             window [handle: API Reference\modules\LrCatalog.html withProlongedWriteAccessDo, SDK 16.1].
--   "paste"   source_uuid selected alone, its masks copied (copySettingsOfActiveSelection, group `masking`
--             [handle: modules\LrDevelopSettingsGroups.html]), then catalog:pasteSettings on all; the selection put
--             back. pasteSettings takes no History name [handle: modules\LrCatalog.html pasteSettings].
-- Answer: { route, photos, call_ms, total_ms, locked, record_history?, error? }. record_history: what
-- catalog:getRecordDevelopHistory() says, absent before 16.1 [handle: modules\LrCatalog.html]. call_ms: the SDK write call(s) alone; without
-- update_ai the changes take effect when the gate ends [handle: modules\LrCatalog.html applyDevelopSettings], so
-- total_ms, the gates included, is the one to compare. Every uuid must be found, or nothing is written.
--
-- The write gate waits 60 s at most (Gate.lua). An SDK call that has started cannot be cancelled from here: the
-- engine bounds its own wait for this command.
--
-- Pending.lua's guard (D16) is not asked: the check writes while an AI mask computes on purpose, to see what raises
-- (issue #347, question 5). What each call did in Lightroom 16.1: docs\reports\phase11\BATCH-347.md.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local DevelopSession = require 'DevelopSession'
local Gate = require 'Gate'
local Log = require 'Log'
local Needs = require 'Needs'
local Photos = require 'Photos'

local BatchProbe = {}

local function fail(code, message)
    return nil, { code = code, message = message, recoverable = false }
end

local function bad(payload)
    local route, uuids = payload.route, payload.photo_uuids
    if route ~= "photo" and route ~= "catalog" and route ~= "paste" then return "route must be photo, catalog or paste" end
    if type(uuids) ~= "table" or #uuids < 1 or #uuids > 100 then return "photo_uuids must name 1-100 photos" end
    if type(payload.update_ai) ~= "boolean" then return "update_ai must be true or false" end
    if type(payload.history_name) ~= "string" or payload.history_name:sub(1, 4) ~= "AVG " then return "history_name must start with 'AVG '" end
    if route == "paste" then
        if type(payload.source_uuid) ~= "string" then return "source_uuid must name the photo copied from" end
    elseif type(payload.settings) ~= "table" or next(payload.settings) == nil then
        return "settings must be a non-empty object"
    end
end

-- The calls this route needs, probed before anything is touched: the error, or nil.
local function missing(payload, catalog, photo)
    local ok, err = Needs.check("Asking whether a photo is locked", "15.3", "photo:", photo, { "isAvailableForEditing" })
    if ok and payload.route == "catalog" then
        ok, err = Needs.check("Batch develop settings", "16.0", "catalog:", catalog, { "applyDevelopSettings" })
    elseif ok and payload.route == "paste" then
        ok, err = Needs.check("Pasting develop settings", "16.0", "catalog:", catalog, { "copySettingsOfActiveSelection", "pasteSettings" })
    elseif ok and payload.update_ai then
        ok, err = Needs.release("Updating AI settings while writing", 16, 0)
    end
    if not ok then return err end
end

-- One write gate around `call`: the locked photos noted before it (so a wait for the gate cannot outlast a lock
-- unseen), the call timed, whatever it or the gate raises kept in out.errors.
local function write(out, catalog, name, photos, call)
    local ok, err = LrTasks.pcall(function()
        for _, p in ipairs(photos) do
            local asked, free = LrTasks.pcall(function() return p.photo:isAvailableForEditing() end)
            if asked and free == false then out.locked[#out.locked + 1] = p.uuid end
        end
        local gated, busy = Gate.write(catalog, name, function()
            local t = LrDate.currentTime()
            local called, why = LrTasks.pcall(call)
            out.call_ms = out.call_ms + (LrDate.currentTime() - t) * 1000
            if not called then error(why, 0) end
        end)
        if not gated then error(busy.message, 0) end
    end)
    if not ok then out.errors[#out.errors + 1] = (#photos == 1 and (photos[1].uuid .. ": ") or "") .. tostring(err) end
end

local routes = {}

function routes.photo(out, payload, catalog, found)
    for _, p in ipairs(found) do
        write(out, catalog, payload.history_name, { p }, function()
            if payload.update_ai then
                p.photo:applyDevelopSettings(payload.settings, payload.history_name, false, true)
            else
                p.photo:applyDevelopSettings(payload.settings, payload.history_name)
            end
        end)
        LrTasks.yield() -- PRD NFR-1
    end
end

local function list(found)
    local photos = {}
    for i, p in ipairs(found) do photos[i] = p.photo end
    return photos
end

function routes.catalog(out, payload, catalog, found)
    local photos = list(found)
    write(out, catalog, payload.history_name, found, function()
        catalog:applyDevelopSettings(photos, payload.settings, payload.history_name, false, payload.update_ai, "AVG batch probe")
    end)
end

function routes.paste(out, payload, catalog, found, source)
    local result, busy = DevelopSession.withPhoto("batch_probe", catalog, source, function()
        local ok, copied = LrTasks.pcall(function() return catalog:copySettingsOfActiveSelection("custom", { masking = true }) end)
        if not ok or copied == false then return { status = "failed", reason = "copySettingsOfActiveSelection: " .. tostring(copied) } end
        write(out, catalog, payload.history_name, found, function()
            if catalog:pasteSettings(list(found), payload.update_ai, payload.replace_masks == true) == false then
                error("pasteSettings answered false", 0)
            end
        end)
        return { status = "done" }
    end, false)
    local reason
    if not result then reason = busy.message else reason = result.reason end
    if reason then out.errors[#out.errors + 1] = tostring(reason) end
end

function BatchProbe.run(payload)
    local why = bad(payload)
    if why then return fail("bad_request", why) end
    local catalog = LrApplication.activeCatalog()
    local found = {}
    for i, uuid in ipairs(payload.photo_uuids) do
        local photo, err = Photos.find(catalog, uuid)
        if not photo then return nil, err end
        found[i] = { photo = photo, uuid = uuid }
    end
    local source
    if payload.route == "paste" then
        local photo, err = Photos.find(catalog, payload.source_uuid)
        if not photo then return nil, err end
        source = photo
    end
    local unavailable = missing(payload, catalog, found[1].photo)
    if unavailable then return nil, unavailable end
    local out = { call_ms = 0, locked = {}, errors = {} }
    local t0 = LrDate.currentTime()
    routes[payload.route](out, payload, catalog, found, source)
    local answer = { route = payload.route, photos = #found, call_ms = out.call_ms,
        total_ms = (LrDate.currentTime() - t0) * 1000, locked = out.locked }
    if Needs.kind(catalog, "getRecordDevelopHistory") == "function" then
        local ok, on = LrTasks.pcall(function() return catalog:getRecordDevelopHistory() end)
        if ok then answer.record_history = on end
    end
    if #out.errors > 0 then answer.error = table.concat(out.errors, "; ") end
    Log.info(string.format("batch_probe: %s, %d photos, %.0f ms %s", payload.route, #found, answer.total_ms, answer.error or ""))
    return answer
end

return BatchProbe
