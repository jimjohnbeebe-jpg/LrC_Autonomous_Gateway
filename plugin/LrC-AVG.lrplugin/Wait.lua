-- Waiting for Lightroom, in a task: moved out of DevelopSession.lua (issue #467), so that ViewFilter.lua, which that file
-- requires, can wait too.

local LrDate = import 'LrDate'
local LrTasks = import 'LrTasks'

local Wait = {}

local POLL_SECONDS = 0.1 -- [upstream claim: Automaat/lightroom-mcp 1040453, DevelopSession.lua POLL_SECONDS]
-- Lightroom may not run the plug-in for 6.7-18.2 s after a switch [handle: issue #324, bridge.log "stall-diag" lines],
-- 21.9 s on a large catalog [handle: Remove.lua selectExactly]. A gap over STALL_SECONDS between two looks at the clock
-- counts as such a stall, and the time allowed starts again after it. The caps bound the whole wait by the clock:
-- STALL_ALLOWANCE over the time asked for [inference: the figures].
local STALL_SECONDS = 2
Wait.STALL_ALLOWANCE = 25

-- A function that answers true while time is left: `seconds`, counted again after each stall, `cap` in all.
function Wait.timer(seconds, cap)
    local t0 = LrDate.currentTime()
    local from, last = t0, t0
    return function()
        local t = LrDate.currentTime()
        if t - last > STALL_SECONDS then from = t end
        last = t
        return t - from < seconds and t - t0 < cap
    end
end

function Wait.waitFor(done, seconds, cap)
    local left = Wait.timer(seconds, cap or seconds + Wait.STALL_ALLOWANCE)
    while left() do
        if done() then return true end
        LrTasks.sleep(POLL_SECONDS)
    end
    return done()
end

return Wait
