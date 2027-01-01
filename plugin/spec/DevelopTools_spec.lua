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
        -- The photos the user locked (issue #403); Locks.lua itself is the real one.
        lr.locked = {}
        local catalog = {
            getTargetPhoto = function() return lr.active end,
            getPath = function() return "D:\\Main.lrcat" end,
            withReadAccessDo = function(_, fn) fn() end,
            findPhotosWithProperty = function() return lr.locked end,
            batchGetPropertyForPlugin = function(_, photos, _, fields)
                local rows = {}
                for _, p in ipairs(photos) do rows[p] = { [fields[1]] = "locked" } end
                return rows
            end,
        }
        _G._PLUGIN = { id = "avg" }
        local Develop = {
            writeTarget = function() return catalog, lr.photo, "U1" end,
            readSettings = function() local t = {}; for k, v in pairs(lr.settings) do t[k] = v end; return t end,
            createSnapshot = function() lr.snapshots = lr.snapshots + 1; return { snapshot_id = "S1" } end,
        }
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn) lr.opened = (lr.opened or 0) + 1; return fn() end
        import("LrApplication").activeCatalog = function() return catalog end
        lr.photo.getDevelopSettings = function() return lr.settings end
        lr.photo.applyDevelopSettings = function(_, settings) for k, v in pairs(settings) do lr.settings[k] = v end end
        local Gate = { write = function(_, _, fn) if lr.gate then lr.gate() end; fn(); return "executed" end }
        DevelopTools = helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = Gate })
    end)

    local function reset() return DevelopTools.reset({ photo_uuid = "U1", snapshot_name = "AVG pre-reset 1", confirm = true }) end

    it("reset answers reset once the settings changed, also late, and reads back the new ones", function()
        LDC.resetAllDevelopAdjustments = function() lr.after, lr.due = { Exposure2012 = 0 }, lr.now + 2 end
        local r = reset()
        assert.are.equal("reset", r.status)
        assert.are.same({ Exposure2012 = 0 }, r.read_back)
        assert.are.equal(1, lr.snapshots)
    end)

    -- issue #378
    it("undoes and redoes one step, says when there is none, and needs confirm", function()
        local LrUndo, calls = import("LrUndo"), {}
        lr.undone = 0
        LrUndo.canUndo = function() return lr.undone < 1 end
        LrUndo.canRedo = function() return lr.undone > 0 end
        LrUndo.undo = function() calls[#calls + 1] = "undo"; lr.undone = lr.undone + 1 end
        LrUndo.redo = function() calls[#calls + 1] = "redo"; lr.undone = lr.undone - 1 end
        assert.are.same({ redone = false, can_redo = false }, DevelopTools.redoLastStep({ confirm = true }))
        assert.are.same({ undone = true, can_undo = false }, DevelopTools.undoLastStep({ confirm = true }))
        assert.are.same({ redone = true, can_redo = false }, DevelopTools.redoLastStep({ confirm = true, photo_uuid = "U1" }))
        assert.are.same({ "undo", "redo" }, calls)
        assert.are.equal(1, lr.opened) -- with a photo: on that photo, in Develop
        local r, err = DevelopTools.redoLastStep({})
        assert.is_nil(r)
        assert.are.equal("bad_request", err.code)
    end)

    -- issues #378 and #403 together: a redo changes no locked photo either
    it("takes a redo of an edit of a locked photo back with an undo, and says so", function()
        local LrUndo, calls = import("LrUndo"), {}
        LrUndo.canUndo = function() return true end
        LrUndo.canRedo = function() return true end
        LrUndo.redo = function() calls[#calls + 1] = "redo"; lr.settings = { Exposure2012 = 2 } end
        LrUndo.undo = function() calls[#calls + 1] = "undo"; lr.settings = { Exposure2012 = 1 } end
        lr.photo.getFormattedMetadata = function() return "A.NEF" end
        lr.photo.getPropertyForPlugin = function() return "locked" end
        lr.locked = { lr.photo }
        local r, err = DevelopTools.redoLastStep({ confirm = true })
        assert.is_nil(r)
        assert.are.equal("edit_protected", err.code)
        assert.truthy(err.message:find("the redo was taken back", 1, true))
        assert.are.same({ "redo", "undo" }, calls)
        assert.are.equal(1, lr.settings.Exposure2012)
    end)

    it("redo names Lightroom's own error", function()
        import("LrUndo").canRedo = function() return true end
        import("LrUndo").redo = function() error("busy") end
        local r, err = DevelopTools.redoLastStep({ confirm = true })
        assert.is_nil(r)
        assert.are.equal("redo_failed", err.code)
    end)

    it("reset answers reset when the change lands too late to hold", function()
        LDC.resetAllDevelopAdjustments = function() lr.after, lr.due = { Exposure2012 = 0 }, lr.now + 4.5 end
        assert.are.equal("reset", reset().status)
    end)

    it("reset answers unchanged when Lightroom took the call and changed nothing", function()
        LDC.resetAllDevelopAdjustments = function() end
        local r = reset()
        assert.are.equal("unchanged", r.status)
        assert.is_true(lr.now < 12)
        lr.now = 0
        assert.are.equal("unchanged", DevelopTools.reset({ photo_uuid = "U1", snapshot_name = "AVG pre-reset 1", confirm = true, plain = true }).status)
        assert.is_true(lr.now < 7)
    end)

    it("reset is called again when Lightroom dropped it while Develop still loaded the photo", function()
        local calls = 0
        LDC.resetAllDevelopAdjustments = function()
            calls = calls + 1
            if lr.now >= 3 then lr.after, lr.due = { Exposure2012 = 0 }, lr.now + 0.5 end
        end
        local r = reset()
        assert.are.equal("reset", r.status)
        assert.are.equal(0, r.read_back.Exposure2012)
        assert.are.equal(2, calls)
        assert.are.equal(1, lr.snapshots)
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

    it("answers a lock that began before its snapshot as the command's error, nothing written (issue #350)", function()
        local locked = { code = "photo_locked", message = "locked", recoverable = true }
        package.loaded.Develop.createSnapshot = function() return nil, locked end
        LDC.resetAllDevelopAdjustments = function() error("must not run") end
        local res, err = DevelopTools.reset({ photo_uuid = "U1", snapshot_name = "AVG pre-reset 1", confirm = true })
        assert.is_nil(res)
        assert.are.equal(locked, err)
    end)

    local function approved(expect, catalog)
        return DevelopTools.setApproved({ photo_uuid = "U1", snapshot_name = "AVG pre-set 1", history_name = "AVG set 1",
            settings = { Exposure2012 = 0.5, Contrast2012 = 10 }, expect = expect, expect_catalog = catalog or "D:\\Main.lrcat" })
    end

    it("set_approved_settings writes when the values are the expected ones, none counting as none", function()
        assert.are.equal("set", approved({ Exposure2012 = 1 + 1e-9 }).status)
        assert.are.same({ Exposure2012 = 0.5, Contrast2012 = 10 }, lr.settings)
    end)

    it("set_approved_settings writes nothing over an edit made while it waited for the write gate", function()
        lr.gate = function() lr.settings.Exposure2012 = 2; lr.settings.Contrast2012 = 3 end
        local r = approved({ Exposure2012 = 1 })
        assert.are.same({ "changed_since", { "Contrast2012", "Exposure2012" } }, { r.status, r.changed_since })
        assert.are.same({ Exposure2012 = 2, Contrast2012 = 3 }, lr.settings)
    end)

    it("set_approved_settings refuses another catalog, and a call without the expected values", function()
        local r, err = approved({ Exposure2012 = 1 }, "D:\\Copy.lrcat")
        assert.is_nil(r)
        assert.are.equal("wrong_catalog", err.code)
        assert.is_nil((approved(nil)))
        assert.are.same({ Exposure2012 = 1 }, lr.settings)
        assert.are.equal(0, lr.snapshots)
    end)

    it("a direct write leaves Lightroom's view alone, whichever photo is active, and keeps the snapshot and the approval check (issue #394)", function()
        lr.active = {}
        local set = { photo_uuid = "U1", snapshot_name = "AVG pre-set 1", history_name = "AVG set 1", settings = { Exposure2012 = 0.5 }, direct = true }
        local r = DevelopTools.setSettings(set)
        assert.are.same({ "set", true, { id = "S1", name = "AVG pre-set 1" }, { Exposure2012 = 0.5 } }, { r.status, r.direct, r.snapshot, r.read_back })
        set.expect, set.expect_catalog = { Exposure2012 = 1 }, "D:\\Main.lrcat"
        assert.are.equal("changed_since", DevelopTools.setApproved(set).status)
        assert.is_nil(lr.opened)
        assert.are.equal(2, lr.snapshots)
        set.direct = nil
        assert.are.equal("failed", DevelopTools.setSettings(set).status) -- through Develop, where the other photo is active
        assert.are.equal(1, lr.opened)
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
