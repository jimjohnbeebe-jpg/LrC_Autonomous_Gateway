-- Bridge command set_upright_guides (GitHub issue #309): Guided Upright from guides the engine converted, on one photo made
-- active in Develop (DevelopTools.run: the checks, the snapshot rule, the view put back). Rewritten from upstream's
-- set_upright_guides [upstream claim: Automaat/lightroom-mcp@c1cda03, plugin\LightroomMCP.lrplugin\HandlerUpright.lua
-- applyGuides]. A thin adapter: the key names and values come from the engine (engine\src\params\upright.ts, rule 03),
-- which also judges `read_back` and puts the photo back.
--
-- set_upright_guides { photo_uuid, settings, mode = { param, value }, transform, history_name, snapshot_name }:
--   1. snapshot, then `settings` (the guides, Upright off, the old matrix cleared) as one History step;
--   2. setValue(mode.param, mode.value), Guided: Lightroom computes the matrix only when Guided is chosen through
--      LrDevelopController with the photo active in Develop, not from applyDevelopSettings [upstream claim: chooseGuided];
--   3. waits until the stored settings are in that mode with a fresh `transform`; Guided chosen again, then the guides
--      written and Guided chosen once more, since a request can be lost (3 of 14) [upstream claim: COMPUTE_TIMEOUT_SECONDS].
-- Answers { uuid, status = "set" | "failed", reason?, snapshot?, wrote, computed, attempts?, read_back, ms }. `wrote`:
-- the photo may have changed, whatever the status. setValue and its PerspectiveUpright are in the SDK reference [handle:
-- API Reference\modules\LrDevelopController.html, setValue and transformPanel]. It worked on a JPEG and its cropped
-- virtual copy, four guides and two, each time at the first attempt [handle: docs\reports\phase11\DEVELOP-309.md "Run 1",
-- LrC 16.1]; the retries of step 3 were not needed there and stay [unverified].

local LrDevelopController = import 'LrDevelopController'
local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local Develop = require 'Develop'
local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local Gate = require 'Gate'
local Locks = require 'Locks'

local Upright = {}

-- The wait after each choice of Guided, and whether the guides are written again before it [upstream claim: HandlerUpright.lua].
local ATTEMPTS = { { seconds = 6 }, { seconds = 7 }, { seconds = 7, rewrite = true } }

-- From the command's start: nothing is written or chosen after it, so the answer, with the snapshot, is back before the
-- engine's 90 s request timeout (engine\src\sync\target.ts WRITE_TIMEOUT_MS), which would leave a late edit unjudged
-- (Greptile on PR #318). One busy catalog gate alone may wait Gate.WAIT_SECONDS, 60.
local LIMIT_SECONDS = 70

local function bad(message)
    return nil, { code = "bad_request", message = message, recoverable = false }
end

function Upright.setGuides(payload)
    local settings, mode, transform, historyName = payload.settings, payload.mode, payload.transform, payload.history_name
    if type(settings) ~= "table" or next(settings) == nil then return bad("settings must be a non-empty object") end
    if type(mode) ~= "table" or type(mode.param) ~= "string" or type(mode.value) ~= "number" then return bad("mode must be { param, value }") end
    if type(transform) ~= "string" then return bad("transform must name a setting") end
    if type(historyName) ~= "string" or historyName:sub(1, 4) ~= "AVG " then return bad("history_name must start with 'AVG ' (PRD FR-4.4)") end
    local started = LrDate.currentTime()
    local function left() return started + LIMIT_SECONDS - LrDate.currentTime() end
    return DevelopTools.run("set_upright_guides", payload, function(catalog, photo, uuid, snapshotName)
        local snap, failed = DevelopTools.snapshot(uuid, snapshotName)
        if not snap then failed.wrote, failed.computed = false, false; return failed end
        local answer = { status = "failed", snapshot = snap, wrote = false, computed = false }
        local previous = Develop.readSettings(catalog, photo)[transform]

        -- nil, or why nothing more may be done; LrDevelopController acts on whichever photo is active.
        local function moved()
            if left() <= 0 then return "Lightroom was too busy: the time for this command ran out" end
            return DevelopTools.moved(catalog, photo) and "another photo became active in Develop" or nil
        end
        local cleared = false
        local function write()
            local why = moved()
            if why then return why end
            local gated, busy = Locks.write(catalog, photo, historyName, function()
                answer.wrote = true
                photo:applyDevelopSettings(settings, historyName)
            end, false, math.min(left(), Gate.WAIT_SECONDS))
            if not gated then return tostring(busy and busy.message) end
            local value = Develop.readSettings(catalog, photo)[transform]
            cleared = value == nil or value == ""
        end
        -- Any matrix is a fresh one once the old one read as cleared; else only one that differs from it.
        local function computed()
            local now = Develop.readSettings(catalog, photo)
            local value = now[transform]
            return now[mode.param] == mode.value and value ~= nil and value ~= "" and (cleared or value ~= previous)
        end
        local function attempt()
            local why = write()
            for i, try in ipairs(ATTEMPTS) do
                if try.rewrite and not why then why = write() end
                why = why or moved()
                if why then return why end
                local late = Locks.late(catalog, { photo })
                if late then return late.message end
                LrDevelopController.setValue(mode.param, mode.value)
                answer.attempts = i
                local done = DevelopSession.waitFor(function() return moved() ~= nil or computed() end, math.min(try.seconds, left()))
                if done and computed() and not DevelopTools.moved(catalog, photo) then answer.computed = true; return nil end
                why = moved()
                if why then return why end
            end
        end

        local ok, why = LrTasks.pcall(attempt) -- a raise after the write must still answer, with the snapshot
        if not ok or why then answer.reason = tostring(why); return answer end
        DevelopSession.flush()
        answer.status = "set"
        return answer
    end)
end

return Upright
