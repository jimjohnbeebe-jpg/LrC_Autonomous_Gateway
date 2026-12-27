-- AiStatus.lua: what Lightroom says of a photo's AI edits and lock (issue #350).
local helper = require 'spec_helper'

local function load(release16)
    helper.sdk.LrDate = { currentTime = function() return 0 end }
    local photos = {
        new = {
            isAvailableForEditing = function() return false end,
            needsUpdateAISettings = function() return true, { { name = "Entrauschen", ok = false, hasUpdateButton = true } } end,
        },
        old = {},
        raising = {
            isAvailableForEditing = function() error("first", 0) end,
            needsUpdateAISettings = function() error("second", 0) end,
        },
    }
    helper.sdk.LrApplication = { activeCatalog = function() return {} end }
    return helper.load('AiStatus', {
        Needs = { kind = function(o, n) return type(o[n]) end, release = function() return release16 or nil end },
        Photos = { find = function(_, uuid)
            if photos[uuid] then return photos[uuid] end
            return nil, { code = "unknown_photo", message = "no photo" }
        end },
    })
end

describe("AiStatus", function()
    it("reads lock and edits, with Lightroom's names, and says found = false for an unknown uuid", function()
        local res = load(true).read({ photo_uuids = { "new", "gone" } })
        assert.are.same({ lock = true, needs_update = true, details = true }, res.supported)
        assert.are.same({ uuid = "new", found = true, available = false, needs_update = true,
            edits = { { name = "Entrauschen", ok = false, has_update_button = true } } }, res.photos[1])
        assert.are.same({ uuid = "gone", found = false }, res.photos[2])
    end)

    it("leaves out what this Lightroom does not have: edits before 16.0, both calls before 15.3", function()
        local res = load(false).read({ photo_uuids = { "new" } })
        assert.is_nil(res.photos[1].edits)
        assert.is_false(res.supported.details)
        res = load(false).read({ photo_uuids = { "old" } })
        assert.are.same({ uuid = "old", found = true }, res.photos[1])
        assert.are.same({ lock = false, needs_update = false, details = false }, res.supported)
    end)

    it("keeps both messages when both calls raise", function()
        local row = load(true).read({ photo_uuids = { "raising" } }).photos[1]
        assert.are.equal("isAvailableForEditing: first; needsUpdateAISettings: second", row.error)
    end)

    it("refuses a payload without photos", function()
        local res, err = load(true).read({ photo_uuids = {} })
        assert.is_nil(res)
        assert.are.equal("bad_request", err.code)
    end)
end)
