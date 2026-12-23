-- LrShutdownApp: Lightroom is quitting. It closes the bridge's listeners, which the monitor loop would take for a
-- lost listener and bind again (Sockets.lua rebindOr); a connected engine then reconnects at once, and the live
-- socket can keep Lightroom from finishing its quit [upstream claim: Automaat commit 070695c, PR #483, LrC 15.6 on
-- macOS; whether our bridge did this on Windows is [unverified]]. So the bridge stops first, as on Disable: in this
-- script's body, where upstream saw it work, then doneFunction is called at once [upstream claim: same commit].
-- Nothing to stop when no bridge started (a disabled plugin), so nothing is loaded either.

if (_G.LrCAVG_BridgeGeneration or 0) > 0 then
    local ok, err = pcall(function() -- plain pcall: not a task, Bridge.stop does not yield
        require('Log').info("plugin: Lightroom is quitting")
        require('Bridge').stop()
    end)
    if not ok then pcall(function() require('Log').error("bridge stop failed: " .. tostring(err)) end) end -- plain pcall: not a task
end

return {
    LrShutdownFunction = function(doneFunction)
        if doneFunction then doneFunction() end
    end,
}
