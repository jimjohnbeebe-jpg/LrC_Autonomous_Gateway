-- People.lua (GitHub issue #373) on a stand-in for LrDevelopController: the waits that end, the callback, the snapshot before the
-- removal, and the Remove tool closed again whatever happened. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("distracting people", function()
    local LDC, lr, People

    before_each(function()
        lr = { now = 0, calls = {}, snapshots = 0, stored = 0, photo = {}, tool = "loupe" }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s)
            lr.now = lr.now + s + (lr.closed and lr.slow or 0)
            if lr.due and lr.now >= lr.due then lr.due = nil; lr.stored = lr.stored + 1; if lr.callback then lr.callback() end end
        end
        import("LrApplicationView").getCurrentModuleName = function() return "develop" end
        import("LrApplication").versionString = function() return "16.1" end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.getSelectedTool = function() return lr.tool end
        LDC.selectTool = function(t) if not lr.stuck then lr.tool = t; lr.closed = t ~= "dust" end end
        LDC.goToRemove = function(_, feature) lr.calls[#lr.calls + 1] = feature; lr.tool = "dust" end
        LDC.detectDistractingPeople = function() assert(lr.tool == "dust"); lr.calls[#lr.calls + 1] = "detect" end
        LDC.applyRemovalOnDetectedDistractingPeople = function(done)
            lr.calls[#lr.calls + 1] = "remove"
            if lr.takes then lr.due = lr.now + lr.takes end
            if not lr.silent then lr.callback = done end
        end
        local catalog = { getTargetPhoto = function() return lr.active end }
        local find = function() return catalog, lr.photo, "U1" end
        local Develop = { target = find, writeTarget = find, readSettings = function() return { n = lr.stored } end,
            createSnapshot = function() lr.snapshots = lr.snapshots + 1; return { snapshot_id = "S1" } end }
        helper.load('Needs')
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn) return fn() end
        helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = {} })
        People = helper.load('People')
    end)

    local function remove() return People.remove({ photo_uuid = "U1", snapshot_name = "AVG pre-people 1" }) end

    it("removes after a snapshot, waits for Lightroom's answer, and puts the tool back", function()
        lr.takes = 30
        local r = remove()
        assert.are.equal("applied", r.status)
        assert.is_true(r.answered)
        assert.is_true(r.closed)
        assert.is_true(r.calm)
        assert.are.equal("S1", r.snapshot.id)
        assert.are.same({ "distractingPeopleRemoval", "detect", "remove", "manualRemove" }, lr.calls)
        assert.are.equal("loupe", lr.tool)
    end)

    it("closes the Remove tool also after an error and with another photo active, and says when it stays open", function()
        lr.takes = 30
        local detect = LDC.detectDistractingPeople
        LDC.detectDistractingPeople = function() detect(); lr.active = {} end
        local r = remove()
        assert.are.equal("failed", r.status)
        assert.is_true(r.closed)
        assert.are.equal("loupe", lr.tool)
        lr.active, lr.stuck = lr.photo, true
        LDC.detectDistractingPeople = detect
        r = remove()
        assert.is_false(r.closed)
        assert.is_false(r.calm)
    end)

    it("says when Lightroom does not answer promptly after the removal", function()
        lr.takes, lr.slow = 30, 2
        local r = remove()
        assert.is_true(r.closed)
        assert.is_false(r.calm)
    end)

    it("takes a change that holds still as done when Lightroom never answers", function()
        lr.takes, lr.silent = 10, true
        local r = remove()
        assert.are.equal("applied", r.status)
        assert.is_false(r.answered)
    end)

    it("stops waiting when nothing happens, and says that nothing changed", function()
        local r = remove()
        assert.are.equal("unchanged", r.status)
        assert.is_true(lr.now < 110)
    end)

    it("takes Lightroom's own 'nobody there' error for an answer, not a failure, and closes the tool", function()
        LDC.applyRemovalOnDetectedDistractingPeople = function() error("No distracting people spots are present for removal.", 0) end
        local r = remove()
        assert.are.equal("unchanged", r.status)
        assert.is_true(r.nobody)
        assert.is_true(r.closed)
        assert.is_true(r.calm)
        assert.are.equal("loupe", lr.tool)
    end)

    it("needs Lightroom 14.5, and answers an error of the removal as failed with the tool put back", function()
        LDC.applyRemovalOnDetectedDistractingPeople = function() error("no", 0) end
        assert.are.equal("failed", remove().status)
        assert.are.equal("loupe", lr.tool)
        LDC.applyRemovalOnDetectedDistractingPeople = nil
        local _, e = remove()
        assert.are.equal("feature_unavailable", e.code)
    end)
end)
