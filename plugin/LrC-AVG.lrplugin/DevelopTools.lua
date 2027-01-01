-- Bridge commands apply_auto, reset_develop and set_process_version (issue #214), and set_develop_settings and
-- undo_last_step (decisions D1 and D2 of epic #207, at the end of this file): ports of upstream's
-- apply_auto_adjustments, reset_develop_adjustments and set_process_version [upstream claim: Automaat/lightroom-mcp
-- 1040453, plugin\LightroomMCP.lrplugin\HandlerDevelop.lua:1055-1325; PRs #407, #410, #411], rewritten. One photo per
-- command, named by photo_uuid; the engine loops over the photos, keeps the time budget, reads the settings before
-- and compares them with `read_back` (engine\src\mcp\tools-develop.ts), so this side names no SDK key (rule 03).
-- Each command:
--   * refuses a photo whose original is missing (Photos.missing) or whose AI mask Lightroom still computes
--     (Develop.writeTarget, Pending.lua), before Lightroom moves;
--   * makes the photo the one active in Develop and puts the view back afterwards (DevelopSession.withPhoto);
--   * takes the snapshot `snapshot_name` ("AVG ...") before it changes anything (AVG-005), once it knows it will;
--   * answers { uuid, status, reason?, snapshot?, read_back, ms }.
-- The History step is Lightroom's own: LrDevelopController calls take no History name [handle: API Reference\modules\
-- LrDevelopController.html, setAutoTone, resetAllDevelopAdjustments, setProcessVersion take none]. Every call here is
-- from SDK 6.0 or 7.4 [handle: same page], below LrSdkMinimumVersion 13.0, so Needs.check only names a build that lacks one.
-- What each call does in Lightroom on Windows is [unverified] until Jim's `npm run develop:check`.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrDevelopController = import 'LrDevelopController'
local LrTasks = import 'LrTasks'
local LrUndo = import 'LrUndo'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local Locks = require 'Locks'
local Log = require 'Log'
local Needs = require 'Needs'
local Photos = require 'Photos'

local DevelopTools = {}

-- After the photo is selected: Lightroom loads it [upstream claim: DevelopSession.lua PHOTO_SETTLE_SECONDS 0.5].
local SETTLE_SECONDS = 0.5
-- Auto: settled once the settings changed and held still 1 s, at least 2 s after the call, within 8 s; a version
-- change confirmed within 5 s [upstream claim: HandlerDevelop.lua autoOperation, AUTO_SETTLE_TIMEOUT_SECONDS, changeProcessVersion].
local AUTO_MIN_SECONDS, AUTO_STABLE_SECONDS, AUTO_SETTLE_SECONDS, VERSION_SECONDS = 2, 1, 8, 5
-- Reset: settled the same way with no minimum, within 5 s [inference: the figure; upstream polls 3 s, 9a658e6].
local RESET_SETTLE_SECONDS = 5
-- Lightroom drops a Reset called while Develop still loads the photo: a new copy with 10 masks, called 0.5 s after the switch
-- from the Library, was never reset, and always was once Develop had shown it for 3 s [handle: docs\reports\phase11\RESET-BRUSH.md
-- "Observed"]. Nothing tells a plugin that Develop is ready, so a Reset that changed nothing within these waits is called again.
local RESET_TRIES = { 2.5, 2.5, RESET_SETTLE_SECONDS }
local PLAIN_TRIES = { 2.5, 2.5 } -- a photo the engine finds at its defaults (`plain`): three tries took 11.7 s [handle: the same]
-- Several controller calls: the last ones may be stored a little after the first [inference: the figure].
local CONTROLLER_MIN_SECONDS = 2
-- Settings that did change get this long to hold still: on LrC 16.1 an Auto Tone had changed eight of them and was
-- answered "failed" at 8 s [handle: docs\reports\phase11\DEVELOP-PARITY\run3\, photo 4C1ADCA6; 20 s is inference].
local CHANGED_SECONDS = 20

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- Two getDevelopSettings tables (or values) equal all the way down.
local function same(a, b)
    if type(a) ~= "table" or type(b) ~= "table" then return a == b end
    for k, v in pairs(a) do if not same(v, b[k]) then return false end end
    for k in pairs(b) do if a[k] == nil then return false end end
    return true
end
-- MaskClean.lua deleteEmptyMasks (issue #217) compares its before and after the same way.
DevelopTools.same = same

-- The snapshot before a change, or nil plus the failed answer. A lock that began after run()'s own check (issues #350, #403)
-- is `refused`: run() answers it as the command's error, so the engine lists the photo as locked.
local function snapshot(uuid, name)
    local snap, err = Develop.createSnapshot({ photo_uuid = uuid, name = name })
    if not snap then
        return nil, { status = "failed", reason = "the snapshot before the change failed: " .. tostring(err and err.message),
            refused = err and (err.code == "photo_locked" or err.code == "edit_protected") and err or nil }
    end
    return { id = snap.snapshot_id, name = name }
end

-- Checked right before each controller write: the user can change the selection while a snapshot waits for the write
-- gate, and LrDevelopController acts on whichever photo is active [inference: PR #231 review].
local function moved(catalog, photo)
    return catalog:getTargetPhoto() ~= photo
end

-- The checks, then `body(catalog, photo, uuid, snapshotName)` on the photo active in Develop; the answer with read_back.
-- `direct`: the photo is written where it is, and Lightroom's view is not touched (setSettings, setApproved).
local function run(name, payload, body, direct)
    if type(payload.photo_uuid) ~= "string" then return fail("bad_request", "photo_uuid must name the photo") end
    local snapshotName = payload.snapshot_name
    if type(snapshotName) ~= "string" or snapshotName:sub(1, 4) ~= "AVG " then return fail("bad_request", "snapshot_name must start with 'AVG '") end
    local catalog, photo, uuid, err = Develop.writeTarget(payload)
    if err then return nil, err end
    local missing = Photos.missing(catalog, photo)
    if missing then return nil, missing end
    local t0 = LrDate.currentTime()
    local result, busy
    if direct then
        result = body(catalog, photo, uuid, snapshotName)
        result.direct = true
    else
        result, busy = DevelopSession.withPhoto(name, catalog, photo, function()
            LrTasks.sleep(SETTLE_SECONDS)
            if catalog:getTargetPhoto() ~= photo then return { status = "failed", reason = "another photo became active in Develop" } end
            local late = Locks.late(catalog, { photo })
            if late then return { refused = late } end
            return body(catalog, photo, uuid, snapshotName)
        end)
    end
    if not result then return nil, busy end
    if result.refused then return nil, result.refused end
    result.uuid, result.read_back = uuid, Develop.readSettings(catalog, photo)
    result.ms = math.floor((LrDate.currentTime() - t0) * 1000)
    Log.info(string.format("%s: %s %s (%s)", name, uuid, tostring(result.status), tostring(result.reason or "")))
    return result
end
-- Upright.lua (issue #309) runs its command the same way.
DevelopTools.run, DevelopTools.snapshot, DevelopTools.moved = run, snapshot, moved

-- One Auto or Reset call (`what`), then the settings read until they settle: at least `least` seconds, at most `most`
-- when nothing changes and CHANGED_SECONDS once something has. Returns "applied" | "unchanged" | "failed", reason; and true when they changed but did not hold in time.
local function callAndSettle(catalog, photo, what, call, least, most)
    if moved(catalog, photo) then return "failed", "another photo became active in Develop before " .. what .. " ran; nothing was changed" end
    local late = Locks.late(catalog, { photo })
    if late then return "failed", late.message end
    local before = Develop.readSettings(catalog, photo)
    local ok, err = LrTasks.pcall(call)
    if not ok then return "failed", tostring(err) end
    DevelopSession.flush()
    local t0 = LrDate.currentTime()
    local last, stableSince = before, t0
    local settled = DevelopSession.waitFor(function()
        if catalog:getTargetPhoto() ~= photo then return true end
        local now, t = Develop.readSettings(catalog, photo), LrDate.currentTime()
        if not same(now, last) then last, stableSince = now, t end
        if same(before, last) then return t - t0 >= most end
        return t - t0 >= least and t - stableSince >= AUTO_STABLE_SECONDS
    end, CHANGED_SECONDS)
    if catalog:getTargetPhoto() ~= photo then return "failed", "another photo became active while " .. what .. " ran" end
    if same(before, last) then return "unchanged" end
    if not settled then return "failed", "the settings did not settle within " .. CHANGED_SECONDS .. " s; check this photo before trying again", true end
    return "applied"
end

-- A change made through several LrDevelopController calls (LensBlur.lua, PointColors.lua, Spots.lua, Reflection.lua), on
-- the photo active in Develop: `check(guard, read)` first, whose reason, when it gives one, skips the photo before anything is
-- written, or whose second value, true, says the photo is as asked already: unchanged; then the snapshot; then `write(guard, read)`, which makes the calls and raises when one was not taken, runs
-- guard() before each, and may read the stored settings with read(); then the stored settings read until they settle. "applied" says only that the stored settings
-- changed: whether they are the ones asked for is the engine's to say from read_back, and so is the put-back.
function DevelopTools.controller(name, payload, what, check, write)
    return run(name, payload, function(catalog, photo, uuid, snapshotName)
        local function guard()
            if moved(catalog, photo) then error("another photo became active in Develop", 0) end
            local late = Locks.late(catalog, { photo })
            if late then error(late.message, 0) end
        end
        local function read() return Develop.readSettings(catalog, photo) end
        local refused, asAsked = check(guard, read)
        if refused then return { status = "skipped", reason = refused .. "; nothing was changed" } end
        if asAsked then return { status = "unchanged" } end
        local snap, failed
        if type(payload.snapshot_id) == "string" then -- a later step of a change whose first step took it (Spots.lua, issue #372; lr_match_color, issue #427)
            snap = { id = payload.snapshot_id, name = snapshotName }
        else
            snap, failed = snapshot(uuid, snapshotName)
        end
        if not snap then return failed end
        local status, reason, late = callAndSettle(catalog, photo, what, function() write(guard, read) end, CONTROLLER_MIN_SECONDS, RESET_SETTLE_SECONDS)
        if late then status, reason = "applied", nil end
        if status == "failed" then DevelopSession.flush() end -- a half-made change becomes a step now, before the engine puts the photo back
        return { status = status, reason = reason, snapshot = snap }
    end)
end

-- apply_auto { photo_uuid, tone, white_balance, snapshot_name }: Auto Tone, then Auto White Balance, as asked.
function DevelopTools.applyAuto(payload)
    local tone, wb = payload.tone == true, payload.white_balance == true
    if not tone and not wb then return fail("bad_request", "tone or white_balance must be true") end
    local present, unavailable = Needs.check("Auto Tone and Auto White Balance", "7.4", "LrDevelopController.", LrDevelopController, { "setAutoTone", "setAutoWhiteBalance", "stopTracking" })
    if not present then return nil, unavailable end
    return run("apply_auto", payload, function(catalog, photo, uuid, snapshotName)
        local snap, failed = snapshot(uuid, snapshotName)
        if not snap then return failed end
        local parts, changed = {}, false
        for _, part in ipairs({ { tone, "tone", LrDevelopController.setAutoTone }, { wb, "white_balance", LrDevelopController.setAutoWhiteBalance } }) do
            if part[1] then
                local status, reason = callAndSettle(catalog, photo, "Auto", part[3], AUTO_MIN_SECONDS, AUTO_SETTLE_SECONDS)
                parts[part[2]] = status
                if status == "failed" then return { status = "failed", reason = part[2] .. ": " .. reason, snapshot = snap, parts = parts } end
                changed = changed or status == "applied"
            end
        end
        return { status = changed and "applied" or "unchanged", snapshot = snap, parts = parts }
    end)
end

-- reset_develop { photo_uuid, confirm = true, snapshot_name }: Lightroom's Reset, which also clears the crop and the
-- masks [upstream claim: Automaat PR #410, tool-contracts.ts reset_develop_adjustments]. Upstream
-- saw a Reset that raised nothing and left the photo as it was [upstream claim: 9a658e6, PR #545], so the settings
-- are read until they change and hold: "reset" when they changed, "unchanged" when they did not, which is also what a photo already at its defaults gives. Which settings still stand
-- is the engine's to say (engine\src\params\reset-check.ts), since this side names no SDK key.
function DevelopTools.reset(payload)
    if payload.confirm ~= true then return fail("bad_request", "confirm must be true: Reset discards every Develop adjustment") end
    local present, unavailable = Needs.check("Reset", "6.0", "LrDevelopController.", LrDevelopController, { "resetAllDevelopAdjustments", "stopTracking" })
    if not present then return nil, unavailable end
    return run("reset_develop", payload, function(catalog, photo, uuid, snapshotName)
        local snap, failed = snapshot(uuid, snapshotName)
        if not snap then return failed end
        local start = Develop.readSettings(catalog, photo)
        local status, reason, late
        for try, seconds in ipairs(payload.plain == true and PLAIN_TRIES or RESET_TRIES) do
            status, reason, late = callAndSettle(catalog, photo, "Reset", LrDevelopController.resetAllDevelopAdjustments, 0, seconds)
            -- A change that landed between two tries is no "unchanged".
            if status == "unchanged" and not same(start, Develop.readSettings(catalog, photo)) then status = "applied" end
            if status ~= "unchanged" then break end
            Log.info(string.format("reset_develop: %s try %d changed nothing in %.1f s", uuid, try, seconds))
        end
        if late then status, reason = "applied", nil end -- it changed the photo; the engine judges the read-back
        return { status = status == "applied" and "reset" or status, reason = reason, snapshot = snap }
    end)
end

-- "Version 1" .. "Version 6", the strings setProcessVersion takes [handle: LrDevelopController.html setProcessVersion].
local function versionNumber(label)
    return type(label) == "string" and tonumber(label:match("^Version ([1-6])$")) or nil
end

-- The photo's version as "Version N". getProcessVersion answers in Lightroom's language ("版本 6" on a Chinese 16.0
-- [upstream claim: Automaat e508895, PR #563]) while setProcessVersion takes the English string, so a label whose only
-- digit is 1 to 6 is read as that version, whatever the words [inference: for the languages other than Chinese]; any
-- other label is given back as it is, and refused below.
local function currentVersion()
    local ok, v = LrTasks.pcall(LrDevelopController.getProcessVersion)
    if not ok then return nil end
    local n = type(v) == "string" and v:match("^%D*([1-6])%D*$")
    return n and ("Version " .. n) or v
end

-- set_process_version { photo_uuid, version = "Version N", masked, confirm = true, snapshot_name }: `masked` is the
-- engine's reading of the photo's mask table; a downgrade on a masked photo is skipped [upstream claim: PR #411].
function DevelopTools.setProcessVersion(payload)
    local want = versionNumber(payload.version)
    if not want then return fail("bad_request", 'version must be "Version 1" to "Version 6"') end
    if payload.confirm ~= true then return fail("bad_request", "confirm must be true: a new process version can change how the photo looks") end
    local present, unavailable = Needs.check("Changing the process version", "6.0", "LrDevelopController.", LrDevelopController, { "getProcessVersion", "setProcessVersion" })
    if not present then return nil, unavailable end
    return run("set_process_version", payload, function(catalog, photo, uuid, snapshotName)
        local previous = currentVersion()
        local had = versionNumber(previous)
        if not had then return { status = "failed", reason = "Lightroom answered an unknown process version: " .. tostring(previous) } end
        if had == want then return { status = "unchanged", previous = previous, actual = previous } end
        if want < had and payload.masked == true then
            return { status = "skipped", previous = previous, actual = previous, reason = "the photo has masks, and a downgrade is refused on a masked photo; keep its process version" }
        end
        local snap, failed = snapshot(uuid, snapshotName)
        if not snap then failed.previous = previous; return failed end
        if moved(catalog, photo) then return { status = "failed", previous = previous, actual = previous, snapshot = snap, reason = "another photo became active in Develop before the change; nothing was changed" } end
        local late = Locks.late(catalog, { photo })
        if late then return { refused = late } end
        local ok, err = LrTasks.pcall(LrDevelopController.setProcessVersion, payload.version)
        local confirmed = ok and DevelopSession.waitFor(function() return catalog:getTargetPhoto() == photo and currentVersion() == payload.version end, VERSION_SECONDS)
        local actual = catalog:getTargetPhoto() == photo and currentVersion() or nil
        if confirmed then return { status = "changed", previous = previous, actual = actual, snapshot = snap } end
        return { status = "failed", previous = previous, actual = actual, snapshot = snap, reason = ok and "Lightroom did not show the new version" or tostring(err) }
    end)
end

-- The answer when the write did not run: the command's error for a photo locked meanwhile, else a failed photo.
local function ungated(busy, snap)
    return { status = "failed", reason = tostring(busy and busy.message), snapshot = snap, refused = busy and busy.code == "edit_protected" and busy or nil }
end

-- set_develop_settings { photo_uuid, settings, history_name, snapshot_name } (decision D1, issue #214; upstream's
-- set_develop_settings [upstream claim: HandlerDevelop.lua setDevelopSettings]): `settings` is an SDK table the
-- engine validated against the pinned dump (engine\src\params\sdk-passthrough.ts), written with applyDevelopSettings
-- as one History step on the photo active in Develop, since Lightroom checks a write only there [handle: LR_SDK_NOTES
-- "Recorded in Phase 8 — 2026-10-09"]. The engine compares read_back and puts the photo back when a key was not taken.
-- With `direct` true (issue #394) the photo is not opened in Develop: the engine sends it when it checked every value
-- against a known range itself. 0.2 s a photo instead of 13 to 14 s, with the same picture [handle:
-- docs\reports\phase11\DEVELOP-WRITE-394.md "Numbers"].
function DevelopTools.setSettings(payload)
    if type(payload.settings) ~= "table" or next(payload.settings) == nil then return fail("bad_request", "settings must be a non-empty object") end
    local historyName = payload.history_name
    if type(historyName) ~= "string" or historyName:sub(1, 4) ~= "AVG " then return fail("bad_request", "history_name must start with 'AVG ' (PRD FR-4.4)") end
    return run("set_develop_settings", payload, function(catalog, photo, uuid, snapshotName)
        local snap, failed = snapshot(uuid, snapshotName)
        if not snap then return failed end
        if payload.direct ~= true and moved(catalog, photo) then return { status = "failed", reason = "another photo became active in Develop before the write; nothing was changed", snapshot = snap } end
        local gated, busy = Locks.write(catalog, photo, historyName, function() photo:applyDevelopSettings(payload.settings, historyName) end)
        if not gated then return ungated(busy, snap) end
        return { status = "set", snapshot = snap }
    end, payload.direct == true)
end

-- As engine\src\params\map.ts canonicalValuesEqual: numbers within 1e-6, tables all the way down.
local function near(a, b)
    if type(a) == "number" and type(b) == "number" then return math.abs(a - b) <= 1e-6 end
    if type(a) ~= "table" or type(b) ~= "table" then return a == b end
    for k, v in pairs(a) do if not near(v, b[k]) then return false end end
    for k in pairs(b) do if a[k] == nil then return false end end
    return true
end

-- set_approved_settings: set_develop_settings plus `expect_catalog`, the catalog path of the dry run the user approved, and
-- `expect`, the values it read (issue #309 group 3; PR #321 review). Another catalog open is refused with wrong_catalog
-- before the photo is looked up: a copied catalog has the same photo uuids. A setting to be written whose value is no
-- longer the expected one (nil: the photo had none) is answered changed_since and nothing is written. Compared inside the
-- write gate, so no edit fits between the check and the write; the gate "Provides read/write access to the catalog
-- database" [handle: LrCatalog.html withWriteAccessDo]. Reading the settings in it works [handle: docs\reports\phase11\REVIEW-309.md run 1, "dry run, then what was approved"]. A command
-- of its own, so that a plugin without the checks refuses it.
function DevelopTools.setApproved(payload)
    if type(payload.settings) ~= "table" or next(payload.settings) == nil then return fail("bad_request", "settings must be a non-empty object") end
    if type(payload.expect) ~= "table" or type(payload.expect_catalog) ~= "string" then return fail("bad_request", "expect and expect_catalog must come from the dry run") end
    local historyName = payload.history_name
    if type(historyName) ~= "string" or historyName:sub(1, 4) ~= "AVG " then return fail("bad_request", "history_name must start with 'AVG ' (PRD FR-4.4)") end
    local open = LrApplication.activeCatalog():getPath()
    if open ~= payload.expect_catalog then
        return fail("wrong_catalog", "the catalog open in Lightroom is " .. tostring(open) .. ", not " .. payload.expect_catalog .. ", where the dry run was made; nothing was written")
    end
    return run("set_approved_settings", payload, function(catalog, photo, uuid, snapshotName)
        local snap, failed = snapshot(uuid, snapshotName)
        if not snap then return failed end
        if payload.direct ~= true and moved(catalog, photo) then return { status = "failed", reason = "another photo became active in Develop before the write; nothing was changed", snapshot = snap } end
        local changed = {}
        local gated, busy = Locks.write(catalog, photo, historyName, function()
            local now = photo:getDevelopSettings()
            for key in pairs(payload.settings) do
                if not near(now[key], payload.expect[key]) then changed[#changed + 1] = key end
            end
            if #changed == 0 then photo:applyDevelopSettings(payload.settings, historyName) end
        end)
        if not gated then return ungated(busy, snap) end
        table.sort(changed)
        if #changed > 0 then return { status = "changed_since", changed_since = changed, snapshot = snap } end
        return { status = "set", snapshot = snap }
    end, payload.direct == true)
end

-- undo_last_step { confirm = true } (decision D2, issue #214; upstream's undo_last_step [upstream claim:
-- HandlerUndo.lua]): Lightroom's Edit > Undo, once. LrUndo.canUndo and LrUndo.undo are from SDK 6.0 [handle:
-- API Reference\modules\LrUndo.html:363, :393]. The history is Lightroom's own, shared with the user and other
-- plug-ins, so the engine refuses it while a session is open. With photo_uuid (the photo of the engine's last
-- set_develop_settings), the undo runs with that photo alone active in Develop, as the write ran (run(), withPhoto):
-- run right after the write in the view it put back, the undo left the write in place [handle:
-- docs\reports\phase11\DEVELOP-CATALOG-D123\run1\, "copy A after the undo": differs]. Whether it reaches the write
-- this way is [unverified]; the engine reads the photo back and says.
local function once(can, act)
    local could = LrUndo[can]() == true
    if could then
        local ok, err = LrTasks.pcall(LrUndo[act])
        if not ok then return nil, "LrUndo." .. act .. ": " .. tostring(err) end
    end
    return could
end

-- One step of `act` ("undo" or "redo") in which no locked photo is changed or unlocked (issue #403); the other one takes it back.
local function onceKeepingLocks(catalog, can, act)
    local back = act == "undo" and "redo" or "undo"
    local canBack = act == "undo" and "canRedo" or "canUndo"
    return Locks.keep(catalog, function() return once(can, act) end, function() if LrUndo[canBack]() then LrUndo[back]() end end, same, act)
end

-- One step of Lightroom's history, back or forward. `word`: "undo" or "redo"; `done`: "undone" or "redone".
local function historyStep(command, payload, word, done, feature)
    local can = word == "undo" and "canUndo" or "canRedo"
    if payload.confirm ~= true then return fail("bad_request", "confirm must be true: Lightroom's undo history is shared with the user and other plug-ins") end
    local present, unavailable = Needs.check(feature, "6.0", "LrUndo.", LrUndo, { "canUndo", "undo", "canRedo", "redo" })
    if not present then return nil, unavailable end
    local could, err, relocked
    if payload.photo_uuid ~= nil then
        local catalog, photo, _, bad = Develop.writeTarget(payload)
        if bad then return nil, bad end
        local result, busy = DevelopSession.withPhoto(command, catalog, photo, function()
            LrTasks.sleep(SETTLE_SECONDS)
            if catalog:getTargetPhoto() ~= photo then return { status = "failed", reason = "another photo became active in Develop; nothing was " .. done } end
            could, err, relocked = onceKeepingLocks(catalog, can, word)
            return { status = "done" }
        end)
        if not result then return nil, busy end
        if result.status ~= "done" then return fail(word .. "_failed", tostring(result.reason)) end
    else
        could, err, relocked = onceKeepingLocks(LrApplication.activeCatalog(), can, word)
    end
    if type(err) == "table" then return nil, err end
    if err then return fail(word .. "_failed", err) end
    Log.info(command .. ": " .. (could and done or "nothing to " .. word) .. (payload.photo_uuid and (" on " .. tostring(payload.photo_uuid)) or ""))
    return { [done] = could, [word == "undo" and "can_undo" or "can_redo"] = LrUndo[can]() == true, locked_again = (relocked or 0) > 0 and relocked or nil }
end

function DevelopTools.undoLastStep(payload) return historyStep("undo_last_step", payload, "undo", "undone", "Undo") end

-- redo_last_step { confirm = true } (issue #378): Lightroom's Edit > Redo, once. LrUndo.canRedo and LrUndo.redo [handle:
-- API Reference\modules\LrUndo.html:352, :382]. With photo_uuid, as the undo it takes back ran. Whether the selection
-- and view put back after that undo leave Lightroom a step to redo is [unverified] until `npm run edit:check -- user-moves`.
function DevelopTools.redoLastStep(payload) return historyStep("redo_last_step", payload, "redo", "redone", "Redo") end

return DevelopTools
