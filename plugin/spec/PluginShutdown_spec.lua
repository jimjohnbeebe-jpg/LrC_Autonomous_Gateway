-- PluginShutdown.lua (LrShutdownApp): Lightroom's quit stops a running bridge and never holds the quit up.
local helper = require 'spec_helper'

describe("PluginShutdown", function()
    local stops, generation

    before_each(function()
        stops, generation = 0, rawget(_G, "LrCAVG_BridgeGeneration")
        package.loaded.Log = helper.log()
        package.loaded.Bridge = { stop = function() stops = stops + 1 end }
    end)

    after_each(function()
        rawset(_G, "LrCAVG_BridgeGeneration", generation)
        package.loaded.Log, package.loaded.Bridge, package.loaded.PluginShutdown = nil, nil, nil
    end)

    local function quit(gen)
        rawset(_G, "LrCAVG_BridgeGeneration", gen)
        local script, done = helper.load('PluginShutdown'), 0
        script.LrShutdownFunction(function() done = done + 1 end)
        script.LrShutdownFunction()
        return done
    end

    it("stops a bridge that started, then reports done", function()
        assert.are.equal(1, quit(2))
        assert.are.equal(1, stops)
    end)

    it("loads and stops nothing when no bridge started", function()
        assert.are.equal(1, quit(nil))
        assert.are.equal(0, stops)
    end)

    it("reports done when stopping fails", function()
        package.loaded.Bridge = { stop = function() error("boom") end }
        assert.are.equal(1, quit(1))
        assert.truthy(package.loaded.Log.lines[2]:find("bridge stop failed", 1, true))
    end)
end)
