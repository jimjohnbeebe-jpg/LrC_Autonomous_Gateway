-- Develop snapshots by name for the snapshot tools (issue #214; upstream's list/create/apply/delete_develop_snapshot
-- [upstream claim: Automaat/lightroom-mcp 1040453, plugin\LightroomMCP.lrplugin\HandlerSnapshots.lua, PR #405], rewritten).
-- create_snapshot stays Develop.createSnapshot: it reads the new snapshot after its write gate returns, which is when
-- Lightroom publishes it [upstream claim: HandlerSnapshots.lua create, "Lightroom publishes the new snapshot only after
-- the write gate returns"].
--   list_snapshots { photo_uuid }: { uuid, snapshots = { { id, name, id_global } } }, read only.
--   delete_snapshot { photo_uuid, snapshot_id }: deleteDevelopSnapshot in a write gate, then read back gone. The SDK
--     names its parameter "ID of the snapshot" only [handle: API Reference\modules\LrPhoto.html deleteDevelopSnapshot].
--     snapshotID deleted 10 of 10 on LrC 15.6 and 0 of 10 on 16.1, raising nothing [handle: docs\reports\phase11\
--     DEVELOP-PARITY.md, runs 2 and 3]; upstream passes id_global, with the photo active in Develop [upstream claim:
--     HandlerSnapshots.lua delete], and that is the one way 16.1 takes: id_global without Develop did nothing there
--     [handle: the same report, run 4]. So upstream's way is first and snapshotID the only fallback, for a Lightroom
--     that does not take the first or a snapshot with no id_global; whether 15.6 takes the first is [unverified].
--   apply_snapshot { ..., restore_view = true }: Develop.applySnapshot on the photo made active in Develop, then the
--     module, the sources and the selection put back (DevelopSession.withPhoto); without restore_view it is
--     Develop.applySnapshot as the session uses it (Lightroom stays in Develop).

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local Locks = require 'Locks'
local Log = require 'Log'
local Photos = require 'Photos'

local Snapshots = {}

-- Upstream waits 5 s for the deletion to show [upstream claim: HandlerSnapshots.lua delete].
local DELETE_SECONDS = 5

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function list(catalog, photo)
    local out = {}
    catalog:withReadAccessDo(function()
        for _, s in ipairs(photo:getDevelopSnapshots() or {}) do
            out[#out + 1] = { id = tostring(s.snapshotID), name = s.name, id_global = s.id_global and tostring(s.id_global) or nil }
        end
    end)
    return out
end

local function has(catalog, photo, id)
    for _, s in ipairs(list(catalog, photo)) do if s.id == id then return s end end
    return nil
end

function Snapshots.list(payload)
    local catalog = LrApplication.activeCatalog()
    local photo, found = Photos.find(catalog, payload.photo_uuid, payload.expect)
    if not photo then return nil, found end
    return { uuid = found.uuid, snapshots = list(catalog, photo) }
end

function Snapshots.delete(payload)
    local id = payload.snapshot_id
    if type(id) ~= "string" or id == "" then return fail("bad_request", "snapshot_id must be a non-empty string") end
    local catalog = LrApplication.activeCatalog()
    local photo, found = Photos.find(catalog, payload.photo_uuid, payload.expect)
    if not photo then return nil, found end
    local snap = has(catalog, photo, id)
    if not snap then return fail("unknown_snapshot", "the photo has no snapshot with id " .. id) end
    local busy
    local function try(way, key)
        local ok, gated, err = LrTasks.pcall(Locks.write, catalog, photo, "AVG delete snapshot", function() photo:deleteDevelopSnapshot(key) end, payload.put_back == true)
        if ok and not gated then busy = err; return false end
        local gone = DevelopSession.waitFor(function() return not has(catalog, photo, id) end, ok and DELETE_SECONDS or 0)
        Log.info(string.format("delete_snapshot: by %s: %s", way, gone and "gone" or (ok and "still listed" or tostring(gated))))
        return gone
    end
    local gone = false
    if snap.id_global then
        local result, locked = DevelopSession.withPhoto("delete_snapshot", catalog, photo, function()
            return { gone = try("id_global in Develop", snap.id_global) }
        end)
        if not result then return nil, locked end
        gone = result.gone == true -- nil when Lightroom did not open the photo in Develop
    end
    if not gone and not busy then gone = try("snapshotID", id) end
    if busy then return nil, busy end
    if not gone then return fail("delete_failed", "Lightroom still lists snapshot " .. id .. " after deleting it", true) end
    return { uuid = found.uuid, snapshot_id = id }
end

function Snapshots.apply(payload)
    if payload.restore_view ~= true then return Develop.applySnapshot(payload) end
    local catalog = LrApplication.activeCatalog()
    local photo, found = Photos.find(catalog, payload.photo_uuid, payload.expect)
    if not photo then return nil, found end
    local applied, err
    local result, busy = DevelopSession.withPhoto("apply_snapshot", catalog, photo, function()
        local ok, raised = LrTasks.pcall(function() applied, err = Develop.applySnapshot(payload) end)
        if not ok then err = { code = "plugin_error", message = tostring(raised), recoverable = false } end
        return { status = applied and "applied" or "failed" }
    end)
    if not result then return nil, busy end
    if applied then return applied end
    if err then return nil, err end
    return fail("not_applied", "the snapshot was not applied: " .. tostring(result.reason), true)
end

return Snapshots
