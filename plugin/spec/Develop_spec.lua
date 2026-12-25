-- Develop's wait before a write to a raw Lightroom still loads in Develop: a write made before the fill-in is lost
-- (docs\reports\phase11\DEVELOP-309.md "Probe"). The clock moves only by sleep; the setting names are the engine's to choose.
local helper = require 'spec_helper'

describe("Develop's wait for a raw still loading", function()
    local Develop, lr

    before_each(function()
        lr = { now = 0, module = "develop", settings = { Profile = "Camera" }, writes = {} }
        lr.photo = {
            getDevelopSettings = function() local t = {}; for k, v in pairs(lr.settings) do t[k] = v end; return t end,
            applyDevelopSettings = function(_, s) lr.writes[#lr.writes + 1] = { at = lr.now, settings = s } end,
        }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s)
            lr.now = lr.now + s
            if lr.due and lr.now >= lr.due then lr.settings.Kelvin, lr.due = 4600, nil end
        end
        import("LrApplicationView").getCurrentModuleName = function() return lr.module end
        local catalog = { withReadAccessDo = function(_, f) f() end, getTargetPhoto = function() return lr.active end }
        import("LrApplication").activeCatalog = function() return catalog end
        Develop = helper.load('Develop', {
            Log = helper.log(), Pending = { refusal = function() end },
            Photos = { find = function() return lr.photo, { uuid = "U1" } end, missing = function() end },
            Gate = { write = function(_, _, f) f(); return "executed" end },
        })
        Develop.watchLoads({ filled = { "Kelvin", "Relative" }, unset = -999999, profile = "Profile", rendered = "Embedded" })
    end)

    local function write(extra)
        local p = { photo_uuid = "U1", settings = { A = 1 }, history_name = "AVG x" }
        for k, v in pairs(extra or {}) do p[k] = v end
        return Develop.applySettings(p)
    end

    it("writes only once Lightroom has filled the white balance in", function()
        lr.due = 1.05
        assert.are.equal("U1", write().uuid)
        assert.is_true(lr.writes[1].at >= 1.05 and lr.writes[1].at < 1.3)
    end)

    it("takes Lightroom's number for no value as not filled in", function()
        lr.settings.Kelvin, lr.due = -999999, 1.05
        write()
        assert.is_true(lr.writes[1].at >= 1.05)
    end)

    it("writes nothing and says so when it is never filled in", function()
        local r, err = write()
        assert.is_nil(r)
        assert.are.equal("photo_loading", err.code)
        assert.are.equal(0, #lr.writes)
    end)

    it("waits for a put-back too, but never refuses it", function()
        assert.are.equal("U1", write({ put_back = true }).uuid)
        assert.are.equal(1, #lr.writes)
    end)

    it("does not wait for a photo not shown in Develop, a loaded or a rendered one, nor without the engine's names", function()
        lr.module = "library"; write()
        lr.module, lr.active = "develop", {}; write()
        lr.active, lr.settings = lr.photo, { Profile = "Camera", Kelvin = 5000 }; write()
        lr.settings = { Profile = "Camera", Relative = 0 }; write()
        lr.settings = { Profile = "Embedded" }; write()
        lr.settings = { Profile = "Camera" }; Develop.watchLoads(nil); write()
        assert.are.equal(6, #lr.writes)
        assert.are.equal(0, lr.now)
    end)
end)
