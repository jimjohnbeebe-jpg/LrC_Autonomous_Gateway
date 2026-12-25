-- Upright.setGuides (issue #309): the guides written with Upright off, Guided chosen until Lightroom has a fresh matrix,
-- written again before the last try, and an answer that says `wrote` whatever failed after. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("Upright", function()
    local Upright, LDC, lr

    before_each(function()
        lr = { now = 0, settings = { Mode = 5, Matrix = "old" }, writes = 0, chosen = 0, needs = 1, photo = {} }
        lr.active = lr.photo
        function lr.photo.applyDevelopSettings(_, settings, name)
            lr.writes, lr.history = lr.writes + 1, name
            for k, v in pairs(settings) do lr.settings[k] = v end
            if lr.keepsMatrix then lr.settings.Matrix = "old" end
        end
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.setValue = function(param, value)
            lr.chosen = lr.chosen + 1
            lr.settings[param] = value
            if lr.chosen >= lr.needs then lr.settings.Matrix = lr.computes or "new" end
        end
        local catalog = { getTargetPhoto = function() return lr.active end }
        local Develop = {
            writeTarget = function() return catalog, lr.photo, "U1" end,
            readSettings = function() local t = {}; for k, v in pairs(lr.settings) do t[k] = v end; return t end,
            createSnapshot = function()
                lr.before = { lr.writes, lr.chosen }
                if lr.noSnapshot then return nil, { message = "no room" } end
                return { snapshot_id = "S1" }
            end,
        }
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn) return fn() end
        local Gate = { WAIT_SECONDS = 60, write = function(_, _, fn, seconds)
            if lr.busy or (lr.slow or 0) > seconds then return nil, { message = "busy" } end
            lr.now = lr.now + (lr.slow or 0)
            fn()
            return "executed"
        end }
        helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = Gate })
        Upright = helper.load('Upright')
    end)

    local function set()
        return Upright.setGuides({ photo_uuid = "U1", snapshot_name = "AVG pre-upright 1", history_name = "AVG upright guides 1",
            settings = { Mode = 0, Guide = "a", Matrix = "" }, mode = { param = "Mode", value = 5 }, transform = "Matrix" })
    end

    it("writes once, chooses Guided once and answers the settings read back", function()
        local r = set()
        assert.are.same({ "set", true, true, 1 }, { r.status, r.wrote, r.computed, r.attempts })
        assert.are.same({ Mode = 5, Guide = "a", Matrix = "new" }, r.read_back)
        assert.are.same({ 1, "AVG upright guides 1" }, { lr.writes, lr.history })
    end)

    it("takes the snapshot before anything is written, and writes nothing without one", function()
        set()
        assert.are.same({ 0, 0 }, lr.before)
        lr.noSnapshot, lr.writes, lr.chosen = true, 0, 0
        local r = set()
        assert.are.same({ "failed", false, 0, 0 }, { r.status, r.wrote, lr.writes, lr.chosen })
    end)

    it("chooses Guided again, and writes the guides again before the last try", function()
        lr.needs = 3
        local r = set()
        assert.are.same({ true, 3, 2 }, { r.computed, r.attempts, lr.writes })
        lr.chosen, lr.needs, lr.writes, lr.now = 0, 99, 0, 0
        r = set()
        assert.are.same({ "set", false, true }, { r.status, r.computed, r.wrote })
        assert.is_true(lr.now < 25)
    end)

    it("takes the old matrix for a new one only when it had read as cleared", function()
        lr.computes = "old"
        assert.is_true(set().computed)
        lr.keepsMatrix = true
        assert.is_false(set().computed)
    end)

    it("writes and chooses nothing after its time, so the answer is back before the engine stops waiting", function()
        lr.slow, lr.needs = 60, 99
        local r = set()
        assert.are.same({ "failed", true, "S1" }, { r.status, r.wrote, r.snapshot.id })
        assert.is_truthy(r.reason:find("time for this command ran out", 1, true))
        assert.are.equal(1, lr.writes)
        assert.is_true(lr.now < 75)
        lr.writes, lr.chosen, lr.slow, lr.now = 0, 0, 0, 0
        package.loaded.DevelopTools.snapshot = function() lr.now = 71; return { id = "S1" } end
        r = set()
        assert.are.same({ "failed", false, 0, 0 }, { r.status, r.wrote, lr.writes, lr.chosen })
    end)

    it("answers failed with the snapshot, and whether it wrote, when the gate is busy, a call raises or the photo moves", function()
        lr.busy = true
        local r = set()
        assert.are.same({ "failed", "busy", false, "S1" }, { r.status, r.reason, r.wrote, r.snapshot.id })
        lr.busy = nil
        LDC.setValue = function() error("no", 0) end
        r = set()
        assert.are.same({ "failed", "no", true }, { r.status, r.reason, r.wrote })
        LDC.setValue = function() lr.active = {} end
        r = set()
        assert.are.same({ "failed", "another photo became active in Develop", true }, { r.status, r.reason, r.wrote })
    end)
end)
