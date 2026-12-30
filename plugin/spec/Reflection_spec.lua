-- Reflection.lua (GitHub issue #356) on a stand-in for LrDevelopController: the Remove tool's panel opened and closed
-- again, the panel and the stored settings read first, the toggle called only when they are not as asked, no snapshot when
-- nothing is written. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("set_reflection_removal", function()
    local LDC, lr, Reflection

    before_each(function()
        lr = { now = 0, calls = {}, snapshots = 0, stored = 0, photo = {}, tool = "loupe", opened = {}, panel = { checkboxState = false, amount = 100, quality = "preview", enabled = true, isSupported = true } }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        import("LrApplication").versionString = function() return "14.4" end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.getSelectedTool = function() return lr.tool end
        LDC.selectTool = function(t) lr.tool = t end
        LDC.goToRemove = function(kind, feature) lr.opened[#lr.opened + 1] = tostring(kind) .. " " .. feature; lr.tool = "dust" end
        LDC.getReflectionRemovalPanelState = function() return lr.tool == "dust" and lr.panel or nil end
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
        -- The stored settings follow the panel unless a spec gives another `filter`.
        lr.settings = function()
            local p = lr.filter or lr.panel or {}
            local list = p.checkboxState and { Filters = { { Name = "Enhance" }, { Name = "Reflections", Images = { { BlendParams = { math.floor(math.abs(p.amount) * 327.68 + 0.5) .. "/32768" } } } } } } or {}
            return { n = lr.stored, FilterList = list }
        end
        local catalog = { getTargetPhoto = function() return lr.active end }
        local find = function() return catalog, lr.photo, "U1" end
        local Develop = { target = find, writeTarget = find, readSettings = function() return lr.settings() end,
            createSnapshot = function() lr.snapshots = lr.snapshots + 1; return { snapshot_id = "S1" } end }
        helper.load('Needs')
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn)
            local ok, r = pcall(fn)
            return ok and r or { status = "failed", reason = r }
        end
        helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = {} })
        lr.log = package.loaded.Log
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
        assert.is_nil(r.before.amount) -- the panel's numbers there are of the photo treated last (issue #424)
        assert.is_nil(r.before.quality)
        assert.are.equal(100, r.after.amount)
        assert.are.equal("S1", r.snapshot.id)
        assert.are.same({ "nil reflectionRemoval", "nil reflectionRemoval" }, lr.opened)
        assert.are.equal("loupe", lr.tool)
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

    it("tells -50 from 50, which are stored as the same number", function()
        lr.panel = { checkboxState = true, amount = 50, quality = "standard", isSupported = true }
        local r = set({ active = true, amount = -50 })
        assert.are.equal("applied", r.status)
        assert.are.equal(-50, r.after.amount)
        assert.are.equal("unchanged", set({ active = true, amount = -50 }).status)
        lr.filter = { checkboxState = true, amount = 30 }
        assert.are.equal("failed", set({ active = true, amount = -60 }).status)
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
        r = set({ active = true })
        assert.are.equal("skipped", r.status)
        assert.is_truthy(r.reason:find("it gave nil", 1, true))
        LDC.getReflectionRemovalPanelState = function() error("no panel", 0) end
        assert.is_truthy(set({ active = true }).reason:find("no panel", 1, true))
        lr.panel, lr.filter = { checkboxState = false, isSupported = true }, { checkboxState = true, amount = 40 }
        LDC.getReflectionRemovalPanelState = function() return lr.panel end
        assert.is_truthy(set({ active = false }).reason:find("do not agree", 1, true))
        assert.are.equal("loupe", lr.tool)
        assert.are.equal(0, lr.snapshots)
        assert.are.equal(0, #lr.calls)
    end)

    it("waits for the panel of this photo, which may first show the photo before", function()
        local mine = lr.panel
        lr.filter = mine
        lr.panel = { checkboxState = true, amount = 100, quality = "preview", isSupported = true }
        local read = LDC.getReflectionRemovalPanelState
        LDC.getReflectionRemovalPanelState = function() if lr.now >= 6 and lr.filter then lr.panel, lr.filter = mine, nil end; return read() end
        assert.are.equal("applied", set({ active = true }).status)
        assert.are.equal(1, #lr.calls)
    end)

    it("fails when the panel does not show the change, or another photo becomes active", function()
        lr.ignore = true
        local r = set({ active = true })
        assert.are.equal("failed", r.status)
        assert.are.equal("S1", r.snapshot.id)
        assert.are.equal("loupe", lr.tool)
        lr.active = {}
        assert.are.equal("failed", set({ active = true }).status)
        assert.are.equal(1, #lr.calls)
    end)

    it("fails when the panel shows an amount that is not stored, and sends no quality after it", function()
        lr.panel = { checkboxState = true, amount = 100, quality = "preview", isSupported = true }
        lr.filter = { checkboxState = true, amount = 100 }
        assert.are.equal("failed", set({ active = true, amount = 40, quality = "best" }).status)
        assert.are.same({ "amount 40" }, lr.calls)
    end)

    it("changes nothing when Lightroom does not open the Remove tool, and leaves one that was open", function()
        LDC.goToRemove = function() end
        assert.are.equal("failed", set({ active = true }).status)
        assert.are.equal(0, lr.snapshots)
        LDC.goToRemove, lr.tool = function() lr.tool = "dust" end, "dust"
        assert.are.equal("applied", set({ active = true }).status)
        assert.are.equal("dust", lr.tool)
    end)

    it("waits until the change is stored, not only shown by the panel", function()
        local toggle, off = LDC.toggleReflectionRemoval, lr.panel
        LDC.toggleReflectionRemoval = function(...)
            toggle(...)
            lr.filter, lr.at = off, lr.now
        end
        local read = LDC.getReflectionRemovalPanelState
        LDC.getReflectionRemovalPanelState = function() if lr.at and lr.now - lr.at >= 18 then lr.filter = nil end; return read() end
        local r = set({ active = true })
        assert.are.equal("applied", r.status)
        assert.is_true(lr.now - lr.at >= 18)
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
