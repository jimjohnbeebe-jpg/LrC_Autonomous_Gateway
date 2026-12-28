-- Reflection.lua (GitHub issue #356) on a stand-in for LrDevelopController: the panel read first, the toggle called only
-- when the checkbox is not as asked, no snapshot when nothing is written. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("set_reflection_removal", function()
    local LDC, lr, Reflection

    before_each(function()
        lr = { now = 0, calls = {}, snapshots = 0, stored = 0, photo = {}, panel = { checkboxState = false, amount = 100, quality = "preview", enabled = true, isSupported = true } }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        import("LrApplication").versionString = function() return "14.4" end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.getReflectionRemovalPanelState = function() return lr.panel end
        local function did(call, fields)
            lr.calls[#lr.calls + 1] = call
            lr.stored = lr.stored + 1
            if lr.ignore then return end
            local p = {}
            for k, v in pairs(lr.panel) do p[k] = v end
            for k, v in pairs(fields) do p[k] = v end
            lr.panel = p
        end
        LDC.toggleReflectionRemoval = function(amount, quality)
            did("toggle " .. tostring(amount) .. " " .. tostring(quality), { checkboxState = not lr.panel.checkboxState, amount = amount, quality = quality })
        end
        LDC.changeReflectionRemovalAmount = function(v) did("amount " .. v, { amount = v }) end
        LDC.changeReflectionRemovalQuality = function(v) did("quality " .. v, { quality = v }) end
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
        Reflection = helper.load('Reflection')
    end)

    local function set(p)
        p.photo_uuid, p.snapshot_name = "U1", "AVG pre-reflection 1"
        return Reflection.set(p)
    end

    it("turns it on with Adobe's defaults, once, and gives the panel before and after", function()
        local r = set({ active = true })
        assert.are.equal("applied", r.status)
        assert.are.same({ "toggle 100 preview" }, lr.calls)
        assert.is_false(r.before.on)
        assert.is_true(r.after.on)
        assert.are.equal("S1", r.snapshot.id)
        r = set({ active = true })
        assert.are.equal("unchanged", r.status)
        assert.are.equal(1, #lr.calls)
        assert.are.equal(1, lr.snapshots)
    end)

    it("changes only what differs on a photo that has it, and keeps what was left out", function()
        lr.panel = { checkboxState = true, amount = 40, quality = "Best", isSupported = true }
        assert.are.equal("applied", set({ active = true, amount = 60 }).status)
        assert.are.equal("applied", set({ active = true, amount = 60, quality = "standard" }).status)
        assert.are.same({ "amount 60", "quality standard" }, lr.calls)
    end)

    it("turns it off with one toggle, and leaves one that is off alone", function()
        assert.are.equal("unchanged", set({ active = false }).status)
        assert.are.equal(0, #lr.calls)
        lr.panel = { checkboxState = true, amount = 40, quality = "best", isSupported = true }
        local r = set({ active = false })
        assert.are.equal("applied", r.status)
        assert.are.same({ "toggle 40 best" }, lr.calls)
        assert.is_false(r.after.on)
    end)

    it("skips a photo that is not supported, or whose panel cannot be read, with nothing written", function()
        lr.panel = { checkboxState = false, isSupported = false }
        local r = set({ active = true })
        assert.are.equal("skipped", r.status)
        assert.is_truthy(r.reason:find("not supported", 1, true))
        lr.panel = nil
        assert.are.equal("skipped", set({ active = true }).status)
        assert.are.equal(0, lr.snapshots)
        assert.are.equal(0, #lr.calls)
    end)

    it("waits for the panel of this photo, which may first show the photo before", function()
        local mine = lr.panel
        lr.panel = { checkboxState = true, amount = 100, quality = "preview", isSupported = true }
        local read = LDC.getReflectionRemovalPanelState
        LDC.getReflectionRemovalPanelState = function() if lr.now >= 1 and lr.now < 1.2 then lr.panel = mine end; return read() end
        assert.are.equal("applied", set({ active = true }).status)
        assert.are.equal(1, #lr.calls)
    end)

    it("fails when the panel does not show the change, or another photo becomes active", function()
        lr.ignore = true
        local r = set({ active = true })
        assert.are.equal("failed", r.status)
        assert.are.equal("S1", r.snapshot.id)
        lr.active = {}
        assert.are.equal("failed", set({ active = true }).status)
        assert.are.equal(1, #lr.calls)
    end)

    it("answers the panel as it is once the change is stored, not as it first showed it", function()
        local toggle, first = LDC.toggleReflectionRemoval, lr.panel
        LDC.toggleReflectionRemoval = function(...)
            toggle(...)
            lr.stored = lr.stored - 1
            local at, read = lr.now, LDC.getReflectionRemovalPanelState
            LDC.getReflectionRemovalPanelState = function() return lr.now - at >= 3 and first or read() end
            package.loaded.Develop.readSettings = function() return { n = lr.now - at >= 4 and 1 or 0 } end
        end
        assert.is_false(set({ active = true }).after.on)
    end)

    it("refuses bad arguments and a Lightroom without the calls, before anything", function()
        for _, p in ipairs({ {}, { active = false, amount = 1 }, { active = true, amount = 101 }, { active = true, amount = 1.5 }, { active = true, quality = "high" } }) do
            local r, err = set(p)
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
        LDC.changeReflectionRemovalQuality = nil
        local r, err = set({ active = true })
        assert.is_nil(r)
        assert.are.equal("feature_unavailable", err.code)
        assert.are.equal(0, lr.snapshots)
    end)
end)
