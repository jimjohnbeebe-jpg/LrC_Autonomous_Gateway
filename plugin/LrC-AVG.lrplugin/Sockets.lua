-- The bridge's two LrSocket listeners (ARCHITECTURE section 3, AVG-004), moved out of Bridge.lua in
-- PHASE4_PLAN row 6. Against a fake Lightroom, main's bridge and this one bound, re-armed and rebound
-- their sockets at the same steps [handle: docs\reports\phase4\variants-plugin-smoke\smoke.txt
-- "== Bridge", "same socket history"]:
--   receive socket (8765): commands from the engine; each line is handed to a new task
--   send socket    (8766): responses and events to the engine
-- The rules they follow (P-13 re-arm and rebind, generation counters) are described at the top of
-- Bridge.lua, whose monitor loop calls the two rebind functions below.
--
-- `B` is the running bridge: { context, generation, S (state), receivePort, sendPort, current(), onLine(line),
-- onSendConnected() }. Callbacks only set flags in `S`; the monitor loop acts on them.

local LrDate = import 'LrDate'
local LrSocket = import 'LrSocket'
local LrTasks = import 'LrTasks'

local Log = require 'Log'
local Stall = require 'Stall'

local Sockets = {}

local function isNoClientError(err)
    return err == "timeout" or err:find("failed to open", 1, true) ~= nil
end

-- "failed to open" is also what LrSocket reports when something else already listens on the port:
-- another process, or an instance of the plugin that Reload Plug-in left running [upstream claim:
-- Automaat commit 923f27d, PluginInfoProvider.lua:95-108, 118-127, 461-462, 518-519]. Recovery stays
-- the same (re-arm), but the failure is logged, at most once per BIND_LOG_SECONDS per socket, with the
-- bridge generation, since an old and a new instance write to the same log (GitHub issue #60). The
-- times live in this generation's state `S`: a new generation logs its own failures, so nothing needs
-- to survive on _G. Whether a clean, idle Lightroom on Windows reports "failed to open" while it
-- re-arms is [unverified]; Automaat saw none on macOS [upstream claim: commit 923f27d message].
local BIND_LOG_SECONDS = 10

local function logBindFailure(B, side, port, err)
    if not err:find("failed to open", 1, true) then return end
    local now, S = LrDate.currentTime(), B.S
    S.bindLoggedAt = S.bindLoggedAt or {}
    if S.bindLoggedAt[side] and now - S.bindLoggedAt[side] < BIND_LOG_SECONDS then return end
    S.bindLoggedAt[side] = now
    Log.warn(string.format("bridge: %s port %d failed to open (%s, generation %d); if this repeats, another "
        .. "process or a leftover instance of this plugin may hold it", side, port, err, B.generation))
end

-- Issue #176: a listener is bound afresh when an event says it is gone (the receive socket closed, or a bind
-- "failed to open" while no engine is connected), instead of on a timer after start: the one startup rebind
-- cost 10-12 s of socket work and lined up with Lightroom's freezes [handle: docs\reports\phase9\stall-174.md
-- "Fix and verification run"]. Automaat rebinds its request socket on the same events [upstream claim: Automaat
-- commit 4a30a85, PR #296]. At most once per REBIND_MIN_SECONDS per side; within it the side re-arms instead, so a
-- Lightroom that reports such events on every idle re-arm cannot turn them into a rebind every 10 s (#174)
-- [inference: whether it does on Windows is what npm run stall:check shows].
local REBIND_MIN_SECONDS = 60

local function rebindOr(B, side, why)
    local S, now = B.S, LrDate.currentTime()
    -- The bind itself died: nothing listens, so ask for a fresh one whatever the limit; bindAgain spaces the tries.
    if S.binding == side then
        S[side .. "NeedsRebind"] = true
        return
    end
    S.rebindAt = S.rebindAt or {}
    if S.rebindAt[side] and now - S.rebindAt[side] < REBIND_MIN_SECONDS then
        S[side .. "NeedsReconnect"] = true
        return
    end
    S.rebindAt[side] = now
    S[side .. "NeedsRebind"] = true
    Stall.rebind(side, why, B.generation)
end
Sockets.rebindOr = rebindOr

local function bindReceive(B, myGen)
    local S = B.S
    local function live() return S.receiveGen == myGen and B.current() end
    return LrSocket.bind {
        functionContext = B.context,
        plugin = _PLUGIN,
        port = B.receivePort,
        mode = "receive",
        onConnected = function()
            if not live() then return end
            S.receiveConnected = true
            -- The listener works: drop a rebind asked for on the last close. Left queued, the monitor ran it
            -- 1.7 s after the engine reconnected and closed that connection [handle: %TEMP%\LrC-AVG\bridge.log
            -- 2026-10-24 10:11:00.819-10:11:02.791, denoise_check_2026-10-24T17-09-00-151Z.json put_back].
            S.receiveNeedsRebind = false
            S.lastInbound = LrDate.currentTime()
            -- A new engine connection. If the send socket still looks connected, that is the
            -- old client it never noticed leaving (P-13): rebind it for the new one.
            if S.sendConnected then
                S.sendConnected = false
                S.sendNeedsRebind = true
            end
            Log.info("bridge: receive: engine connected")
        end,
        -- onMessage runs in a non-yielding context, so it only hands the line to a new task
        -- [upstream claim: PluginInfoProvider.lua:419-426].
        onMessage = function(_, message)
            if not live() then return end
            S.lastInbound = LrDate.currentTime()
            LrTasks.startAsyncTask(function() B.onLine(message) end)
        end,
        onClosed = function()
            if not live() then return end
            S.receiveConnected = false
            Log.info("bridge: receive: closed")
            rebindOr(B, "receive", "closed")
        end,
        onError = function(_, err)
            if not live() then return end
            local e = tostring(err)
            logBindFailure(B, "receive", B.receivePort, e)
            if isNoClientError(e) then
                if not S.receiveConnected and e:find("failed to open", 1, true) then rebindOr(B, "receive", "failed to open")
                elseif not S.receiveConnected then S.receiveNeedsReconnect = true end
            else
                S.receiveConnected = false
                S.receiveNeedsReconnect = true
                Log.warn("bridge: receive: error " .. e)
            end
        end,
    }
end

local function bindSend(B, myGen)
    local S = B.S
    local function live() return S.sendGen == myGen and B.current() end
    return LrSocket.bind {
        functionContext = B.context,
        plugin = _PLUGIN,
        port = B.sendPort,
        mode = "send",
        onConnected = function()
            if not live() then return end
            S.sendConnected = true
            Log.info("bridge: send: engine connected")
            LrTasks.startAsyncTask(B.onSendConnected)
        end,
        onClosed = function()
            if not live() then return end
            S.sendConnected = false
            S.sendNeedsRebind = true
            Log.info("bridge: send: closed")
        end,
        onError = function(_, err)
            if not live() then return end
            local e = tostring(err)
            logBindFailure(B, "send", B.sendPort, e)
            if isNoClientError(e) then
                if not S.sendConnected and e:find("failed to open", 1, true) then rebindOr(B, "send", "failed to open")
                elseif not S.sendConnected then S.sendNeedsReconnect = true end
            else
                S.sendConnected = false
                S.sendNeedsRebind = true
                Log.warn("bridge: send: error " .. e)
            end
        end,
    }
end

-- The pause before binding again after a bind that died, doubled each time up to the maximum: a port can stay
-- held for long, and socket work can freeze Lightroom (issue #174) [inference: the figures].
local BIND_RETRY_SECONDS, BIND_RETRY_MAX_SECONDS = 2, 30

-- Close and bind again. The generation is bumped before close() so a callback fired during
-- close sees itself as stale [upstream claim: PluginInfoProvider.lua:462-467, 520-526].
-- The old socket is dropped before binding, so a bind that raises leaves no socket and the
-- next tick binds again.
-- The flags are cleared before the bind, not after: while another Lightroom or instance still holds the port,
-- LrSocket.bind can call onClosed before it returns, and clearing afterwards lost that request, so nothing
-- listened and nothing retried [upstream claim: Automaat commit 76c350f, PR #518, LrC 16.0.1 on macOS; on
-- Windows [unverified]]. Such a bind is tried again at S.<side>RetryAt (Sockets.due).
local function bindAgain(B, side, bind)
    local S = B.S
    local gen, socket = side .. "Gen", side .. "Socket"
    S[gen] = S[gen] + 1
    if S[socket] then LrTasks.pcall(function() S[socket]:close() end) end
    S[socket], S[side .. "Connected"] = nil, false
    LrTasks.sleep(0.1)
    S[side .. "NeedsRebind"], S[side .. "NeedsReconnect"] = false, false
    S.binding = side
    S[socket] = bind(B, S[gen])
    S.binding = nil
    if not S[side .. "NeedsRebind"] then
        S[side .. "BindTries"], S[side .. "RetryAt"] = 0, nil
        return
    end
    local tries = (S[side .. "BindTries"] or 0) + 1
    local pause = math.min(BIND_RETRY_SECONDS * 2 ^ (tries - 1), BIND_RETRY_MAX_SECONDS)
    S[side .. "BindTries"], S[side .. "RetryAt"] = tries, LrDate.currentTime() + pause
    Log.warn(string.format("bridge: %s socket closed while binding (generation %d, try %d); binding again in %d s",
        side, B.generation, tries, pause))
end

-- False while the pause after a bind that died still runs (Bridge.lua tendSockets).
function Sockets.due(B, side)
    local at = B.S[side .. "RetryAt"]
    return at == nil or LrDate.currentTime() >= at
end

function Sockets.rebindReceive(B)
    bindAgain(B, "receive", bindReceive)
    B.S.boundAt = LrDate.currentTime() -- Bridge.lua OVERLAP_REBIND_SECONDS counts from here
end

function Sockets.rebindSend(B)
    bindAgain(B, "send", bindSend)
end

return Sockets
