-- Rotate.photo (issue #309): one turn, never a second one, the orientation read back.
local helper = require 'spec_helper'

describe("Rotate.photo", function()
    local Rotate, lr
    local RIGHT = { AB = "BC", BC = "CD", CD = "DA", DA = "AB" }

    before_each(function()
        lr = { orientation = "AB", format = "RAW", turned = 0, slept = 0, late = 0 }
        import("LrTasks").sleep = function()
            lr.slept = lr.slept + 1
            if lr.slept == lr.late then lr.orientation = "BC" end
        end
        local photo = {
            getRawMetadata = function(_, key)
                if key == "orientation" and lr.rawRaises then error("unknown key", 0) end
                return key == "fileFormat" and lr.format or key == "orientation" and lr.orientation or nil
            end,
            getDevelopSettings = function() return { orientation = lr.settings } end,
            rotateRight = function() lr.turned = lr.turned + 1; if lr.turn then lr.turn() end end,
            rotateLeft = function() error("wrong way") end,
        }
        import("LrApplication").activeCatalog = function() return { withReadAccessDo = function(_, f) f() end } end
        Rotate = helper.load('Rotate', {
            Photos = { find = function() return photo, { uuid = "U1", filename = "a.NEF" } end },
            Pending = { refusal = function() return lr.pending end },
        })
    end)
    after_each(function() import("LrTasks").sleep = function() end end)

    local function right() return Rotate.photo({ photo_uuid = "U1", direction = "right", turns = RIGHT }) end

    it("turns once and answers the orientation before and after", function()
        lr.turn = function() lr.orientation = "BC" end
        assert.are.same({ uuid = "U1", filename = "a.NEF", before = "AB", after = "BC" }, right())
        assert.are.equal(1, lr.turned)
        assert.are.equal(0, lr.slept)
    end)

    it("waits for a late read-back", function()
        lr.late = 3
        assert.are.equal("BC", right().after)
        assert.are.equal(1, lr.turned)
    end)

    it("answers the old orientation of a turn Lightroom ignored, without turning again", function()
        assert.are.equal("AB", right().after)
        assert.are.equal(1, lr.turned)
    end)

    it("reports a turn that raised after it was made", function()
        lr.turn = function() lr.orientation = "BC"; error("boom", 0) end
        local r = right()
        assert.are.equal("boom", r.write_error)
        assert.are.equal("BC", r.after)
        assert.are.equal(1, lr.turned)
    end)

    it("reads the develop settings' orientation when the metadata gives none", function()
        lr.orientation, lr.settings = nil, "CD"
        lr.turn = function() lr.settings = "DA" end
        local r = right()
        assert.are.equal("CD", r.before)
        assert.are.equal("DA", r.after)
    end)

    it("reads the develop settings' orientation when the metadata read raises", function()
        lr.rawRaises, lr.settings = true, "AB"
        lr.turn = function() lr.settings = "BC" end
        local r = right()
        assert.are.equal("AB", r.before)
        assert.are.equal("BC", r.after)
        assert.are.equal(1, lr.turned)
    end)

    it("turns no video, no photo of an unknown orientation and none whose AI mask computes", function()
        local function refused(code)
            local r, err = right()
            assert.is_nil(r)
            assert.are.equal(code, err.code)
        end
        lr.format = "VIDEO"
        refused("unsupported_video")
        lr.format, lr.orientation = "RAW", "XY"
        refused("unknown_orientation")
        lr.orientation = nil
        refused("read_failed")
        lr.pending = { code = "ai_compute_pending" }
        refused("ai_compute_pending")
        assert.are.equal(0, lr.turned)
    end)
end)
