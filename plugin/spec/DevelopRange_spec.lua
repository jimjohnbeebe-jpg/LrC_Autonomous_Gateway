-- DevelopRange.get: the first name Lightroom has a value for wins, and a name with a range but no value is
-- reported as unknown, never as a range.
local helper = require 'spec_helper'

describe("DevelopRange", function()
    local DevelopRange

    before_each(function()
        local LDC = import("LrDevelopController")
        LDC.getRange = function(p) if p == "Exposure" then return -5, 5 end return -100, 100 end
        LDC.getValue = function(p) if p == "Exposure" then return 0.5 end end
        local photo = {}
        local catalog = { getTargetPhoto = function() return photo end }
        DevelopRange = helper.load('DevelopRange', {
            Develop = { target = function() return catalog, photo, "U1" end },
            DevelopSession = { withPhoto = function(_, _, _, fn) return fn() end },
            Needs = { check = function() return true end },
            Photos = { missing = function() end },
        })
    end)

    it("answers range and value, or why there is none", function()
        local r = DevelopRange.get({ photo_uuid = "U1", params = {
            { name = "exposure", candidates = { "Exposure", "Exposure2012" } },
            { name = "bogus", candidates = { "Bogus" } },
        } })
        assert.are.same({ name = "exposure", parameter = "Exposure", min = -5, max = 5, value = 0.5 }, r.ranges[1])
        assert.are.equal("bogus", r.ranges[2].name)
        assert.is_nil(r.ranges[2].min)
        assert.is_string(r.ranges[2].error)
    end)
end)
