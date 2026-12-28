-- Issue #359: set_iptc's contact, job, content and release fields and the copyright state, and how get_metadata sends them.
local helper = require 'spec_helper'

describe("Metadata's extended IPTC fields", function()
    local Metadata, held, formattedReads, batchFails

    before_each(function()
        held, formattedReads, batchFails = { path = "D:\\a.NEF", title = "T" }, {}, false
        local photo = {
            getRawMetadata = function(_, key) return held[key] end,
            getFormattedMetadata = function(_, key) formattedReads[key] = true return held[key] end,
            setRawMetadata = function(_, key, value) held[key] = value end,
        }
        local function row() if batchFails then error("no batch") end return { [photo] = held } end
        import("LrApplication").activeCatalog = function()
            return helper.catalog({ getPath = function() return "D:\\Main.lrcat" end, batchGetRawMetadata = row, batchGetFormattedMetadata = row })
        end
        local Photos = helper.load('Photos', { Log = helper.log() })
        Photos.find = function() return photo, { uuid = "U1", filename = "a.NEF" } end
        local none = function() return { paths = {} } end
        Metadata = helper.load('Metadata', { Photos = Photos, KeywordTree = { listed = none, ofPhoto = none, fold = string.lower },
            Needs = { release = function() return true end }, Gate = { run = function(_, _, fn) fn() end }, Log = helper.log() })
    end)

    it("writes them, with only the ones given in before and after", function()
        held.event = "Old"
        local r = Metadata.setIptc({ photo_uuid = "U1", event = "Fair", copyrightState = "copyrighted" })
        assert.are.same({ "Old", "unknown", "T" }, { r.before.event, r.before.copyrightState, r.before.title })
        assert.are.same({ "Fair", "copyrighted", "T" }, { r.after.event, r.after.copyrightState, r.after.title })
        assert.is_nil(r.after.provider)
        assert.is_nil(formattedReads.copyrightState) -- read unformatted
    end)

    it("refuses a value that is no text, and a call with no field", function()
        for _, bad in ipairs({ { modelAge = 34 }, {} }) do
            bad.photo_uuid = "U1"
            local r, err = Metadata.setIptc(bad)
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
    end)

    it("sends the ones that hold something, altitude and direction, by the batch read and one by one alike", function()
        held.event, held.provider, held.copyrightState, held.gpsAltitude = "Fair", "", "unknown", 0
        for _, fails in ipairs({ false, true }) do
            batchFails = fails
            local r = Metadata.getMetadata({ photo_uuid = "U1" })
            assert.are.same({ "Fair", "T", "", 0, false }, { r.event, r.title, r.headline, r.gps_altitude, r.gps_direction })
            assert.is_nil(r.provider)
            assert.is_nil(r.copyrightState)
            assert.is_nil(r.errors)
        end
        held.copyrightState = "copyrighted"
        assert.are.equal("copyrighted", Metadata.getMetadata({ photo_uuid = "U1" }).copyrightState)
    end)
end)
