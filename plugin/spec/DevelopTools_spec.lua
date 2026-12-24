-- DevelopTools.reset and setProcessVersion: a Reset that changed nothing is not answered "reset" (upstream PR #545),
-- and a process version named in another language is read (upstream PR #563). The clock moves only by sleep.
local helper = require 'spec_helper'

describe("DevelopTools", function()
    local DevelopTools, LDC, lr

    before_each(function()
        lr = { now = 0, settings = { Exposure2012 = 1 }, version = "Version 6", photo = {}, snapshots = 0 }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s)
            lr.now = lr.now + s
            if lr.due and lr.now >= lr.due then lr.settings, lr.due = lr.after, nil end
        end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.getProcessVersion = function() return lr.version end
        LDC.setProcessVersion = function(v) lr.asked = v; lr.version = lr.label and (lr.label .. v:match("%d")) or v end
        import("LrApplication").versionString = function() return "15.6" end
        local catalog = { getTargetPhoto = function() return lr.active end }
        local Develop = {
            writeTarget = function() return catalog, lr.photo, "U1" end,
            readSettings = function() local t = {}; for k, v in pairs(lr.settings) do t[k] = v end; return t end,
            createSnapshot = function() lr.snapshots = lr.snapshots + 1; return { snapshot_id = "S1" } end,
        }
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn) return fn() end
        DevelopTools = helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = {} })
    end)

    local function reset() return DevelopTools.reset({ photo_uuid = "U1", snapshot_name = "AVG pre-reset 1", confirm = true }) end

    it("reset answers reset once the settings changed, also late, and reads back the new ones", function()
        LDC.resetAllDevelopAdjustments = function() lr.after, lr.due = { Exposure2012 = 0 }, lr.now + 2 end
        local r = reset()
        assert.are.equal("reset", r.status)
        assert.are.same({ Exposure2012 = 0 }, r.read_back)
        assert.are.equal(1, lr.snapshots)
    end)

    it("reset answers reset when the change lands too late to hold", function()
        LDC.resetAllDevelopAdjustments = function() lr.after, lr.due = { Exposure2012 = 0 }, lr.now + 4.5 end
        assert.are.equal("reset", reset().status)
    end)

    it("reset answers unchanged when Lightroom took the call and changed nothing", function()
        LDC.resetAllDevelopAdjustments = function() end
        local r = reset()
        assert.are.equal("unchanged", r.status)
        assert.is_true(lr.now < 6)
    end)

    it("apply_auto waits past 8 s for a change that is still landing, and not for a photo with nothing to change", function()
        LDC.setAutoWhiteBalance = function() end
        LDC.setAutoTone = function() lr.after, lr.due = { Exposure2012 = 2 }, lr.now + 7.5 end
        local ask = { photo_uuid = "U1", snapshot_name = "AVG pre-auto 1", tone = true }
        assert.are.equal("applied", DevelopTools.applyAuto(ask).status)
        LDC.setAutoTone = function() end
        lr.now = 0
        assert.are.equal("unchanged", DevelopTools.applyAuto(ask).status)
        assert.is_true(lr.now < 9)
    end)

    it("reset answers failed when the call raises or another photo is active", function()
        LDC.resetAllDevelopAdjustments = function() error("no", 0) end
        assert.are.equal("failed", reset().status)
        LDC.resetAllDevelopAdjustments = function() lr.active = {} end
        assert.are.equal("failed", reset().status)
    end)

    local function version(v) return DevelopTools.setProcessVersion({ photo_uuid = "U1", snapshot_name = "AVG pre-v 1", confirm = true, version = v }) end

    it("set_process_version reads the version in any language and asks for it in English", function()
        for _, label in ipairs({ "Version ", "版本 ", "版本", "Versión " }) do
            lr.label, lr.version = label, label .. "6"
            assert.are.equal("unchanged", version("Version 6").status)
            local r = version("Version 5")
            assert.are.equal("Version 5", lr.asked)
            assert.are.same({ "changed", "Version 6", "Version 5" }, { r.status, r.previous, r.actual })
        end
    end)

    it("set_process_version refuses a label it cannot read, and changes nothing", function()
        for _, label in ipairs({ "Version 7", "Version 5.7", "Version", "16" }) do
            lr.version = label
            assert.are.equal("failed", version("Version 6").status)
        end
        assert.is_nil(lr.asked)
        assert.are.equal(0, lr.snapshots)
        assert.is_nil((version("版本 6")))
    end)
end)
