-- Enhance.lua (GitHub issue #422) on a stand-in for LrDevelopController: what is refused before a snapshot, the one call it
-- makes, and what it waits for. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("set_enhance", function()
    local LDC, lr, Enhance

    before_each(function()
        lr = { now = 0, calls = {}, snapshots = 0, stored = 0, photo = {}, panel = { rawDetailsState = false, superResState = false, denoiseState = false } }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        import("LrApplication").versionString = function() return "15.2" end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.getEnhancePanelState = function() return lr.panel end
        LDC.setEnhance = function(name, value)
            lr.calls[#lr.calls + 1] = name .. " " .. tostring(value)
            if lr.raises then error(lr.raises, 0) end
            if lr.ignore then return end
            local p = {}
            for k, v in pairs(lr.panel) do p[k] = v end
            p[name .. "State"] = value
            lr.panel, lr.stored = p, lr.stored + 1
        end
        local catalog = { getTargetPhoto = function() return lr.active end }
        local find = function() return catalog, lr.photo, "U1" end
        local Develop = { target = find, writeTarget = find, readSettings = function() return { n = lr.stored } end,
            createSnapshot = function() lr.snapshots = lr.snapshots + 1; return { snapshot_id = "S1" } end }
        helper.load('Needs')
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn)
            local ok, r = pcall(fn)
            return ok and r or { status = "failed", reason = r }
        end
        helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = {} })
        Enhance = helper.load('Enhance')
    end)

    local function set(option, active)
        return Enhance.set({ photo_uuid = "U1", snapshot_name = "AVG pre-enhance 1", option = option, active = active })
    end

    it("turns each option on and off with one call, a snapshot first, and leaves one that is so already alone", function()
        for i, o in ipairs({ { "raw_details", "rawDetails" }, { "super_resolution", "superRes" } }) do
            local r = set(o[1], true)
            assert.are.equal("applied", r.status)
            assert.are.equal("S1", r.snapshot.id)
            assert.are.same({ false, true }, { r.before[o[1]], r.after[o[1]] })
            assert.are.equal("unchanged", set(o[1], true).status)
            r = set(o[1], false)
            assert.are.same({ "applied", false }, { r.status, r.after[o[1]] })
            assert.are.equal("unchanged", set(o[1], false).status)
            assert.are.equal(2 * i, lr.snapshots)
            assert.are.same({ o[2] .. " true", o[2] .. " false" }, { lr.calls[2 * i - 1], lr.calls[2 * i] })
        end
    end)

    it("changes nothing on a photo with Denoise, and says which edit is in the way", function()
        lr.panel.denoiseState = true
        lr.panel.superResEnabled = false
        for _, ask in ipairs({ { "super_resolution", true }, { "raw_details", true }, { "raw_details", false } }) do
            local r = set(ask[1], ask[2])
            assert.are.same({ "skipped", "denoise" }, { r.status, r.conflict })
            assert.is_truthy(r.reason:find("Denoise is on", 1, true))
        end
        assert.are.equal("unchanged", set("super_resolution", false).status)
        assert.are.same({ 0, 0 }, { lr.snapshots, #lr.calls })
    end)

    it("skips a photo Lightroom does not offer it for, or whose panel cannot be read", function()
        lr.panel.rawDetailsEnabled = false
        local r = set("raw_details", true)
        assert.are.equal("skipped", r.status)
        assert.is_nil(r.conflict)
        assert.is_truthy(r.reason:find("does not offer Raw Details", 1, true))
        lr.panel = nil
        assert.is_truthy(set("raw_details", true).reason:find("it gave nil", 1, true))
        assert.are.same({ 0, 0 }, { lr.snapshots, #lr.calls })
    end)

    it("waits for the panel of this photo, which may first show the photo before", function()
        local mine = lr.panel
        lr.panel = { rawDetailsState = false, superResState = true, denoiseState = false }
        LDC.getEnhancePanelState = function() if mine and lr.now >= 1.5 then lr.panel, mine = mine, nil end; return lr.panel end
        assert.are.equal("applied", set("super_resolution", true).status)
        assert.are.equal(1, #lr.calls)
    end)

    it("fails with the snapshot named when Lightroom refuses, does not show it, or another photo becomes active", function()
        lr.raises = "not compatible with this photo format"
        local r = set("raw_details", true)
        assert.are.same({ "failed", "S1" }, { r.status, r.snapshot.id })
        assert.is_truthy(r.reason:find("not compatible", 1, true))
        lr.raises, lr.ignore = nil, true
        assert.is_truthy(set("raw_details", true).reason:find("did not show Raw Details on", 1, true))
        lr.active = {}
        assert.are.equal("failed", set("raw_details", true).status)
        assert.are.equal(2, #lr.calls)
    end)

    it("refuses bad arguments, and a Lightroom without setEnhance, before anything", function()
        for _, ask in ipairs({ { "denoise", true }, { "raw_details" }, {} }) do
            local r, err = set(ask[1], ask[2])
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
        LDC.setEnhance = nil
        local r, err = set("raw_details", true)
        assert.is_nil(r)
        assert.are.equal("feature_unavailable", err.code)
        assert.are.equal(0, lr.snapshots)
    end)
end)
