-- ParityProbe.lua (a spike for `npm run parity:probes`): what Lightroom raises is an answer, a mask call only reaches the
-- photo open in Develop, and the view filter is put back as it was before the first change.
local helper = require 'spec_helper'

describe("parity_probe", function()
    local ParityProbe, photo, active, filter, sets

    before_each(function()
        photo, sets = {}, 0
        active, filter = photo, { filtersActive = false, columns = {} }
        import("LrDate").currentTime = function() return 0 end
        import("LrApplication").activeCatalog = function()
            return {
                getTargetPhoto = function() return active end,
                getCurrentViewFilter = function() return filter end,
                setViewFilter = function(_, f) sets, filter = sets + 1, f; return true end,
            }
        end
        import("LrDevelopController").getSelectedTool = function() return "masking" end
        import("LrDevelopController").createNewMask = function() error("no depth", 0) end
        ParityProbe = helper.load('ParityProbe', { Log = helper.log(), Gate = {}, Transfer = {},
            Photos = { find = function(_, uuid) if uuid == "U1" then return photo end return nil, { code = "unknown_photo" } end } })
    end)

    it("answers what Lightroom raised", function()
        assert.are.equal("no depth", ParityProbe.run({ op = "mask", photo_uuid = "U1", mask_type = "rangeMask", subtype = "depth" }).error)
    end)

    it("calls nothing for another photo, an unknown one, none or an unknown op", function()
        active = {}
        for code, payload in pairs({ target_mismatch = { op = "mask", photo_uuid = "U1" }, unknown_photo = { op = "mask", photo_uuid = "U2" }, bad_request = { op = "mask" } }) do
            local _, err = ParityProbe.run(payload)
            assert.are.equal(code, err.code)
        end
        local _, err = ParityProbe.run({ op = "x" })
        assert.are.equal("bad_request", err.code)
    end)

    it("puts back the filter there was before the first change, once", function()
        local first = filter
        ParityProbe.run({ op = "filter", set = { filtersActive = true } })
        assert.is_true(ParityProbe.run({ op = "filter", set = { filtersActive = true, minRating = 4 } }).filter.filtersActive)
        ParityProbe.run({ op = "filter", restore = true })
        assert.are.equal(first, filter)
        ParityProbe.run({ op = "filter", restore = true })
        assert.are.equal(3, sets)
    end)
end)
