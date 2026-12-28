-- Issue #401: a listing with `light` carries what tells a photo's light (Photos.lua describePage), and get_selection pages.
local helper = require 'spec_helper'

describe("Photos.describePage with light", function()
    local Photos, a, b
    local function photo(uuid, id, raw)
        local p = { localIdentifier = id, raw = { uuid = uuid, isVirtualCopy = false, fileFormat = "RAW" }, formatted = { fileName = uuid .. ".NEF" } }
        for k, v in pairs(raw or {}) do p.raw[k] = v end
        p.getRawMetadata = function(_, key) return p.raw[key] end
        p.getFormattedMetadata = function(_, key) return p.formatted[key] end
        return p
    end
    local function batch(field, keysSeen)
        return function(_, list, keys)
            local out = {}
            for _, p in ipairs(list) do
                out[p] = {}
                for _, k in ipairs(keys) do
                    out[p][k] = p[field][k]
                    if keysSeen then keysSeen[k] = true end
                end
            end
            return out
        end
    end

    before_each(function()
        Photos = helper.load('Photos', { Log = helper.log() })
        a = photo("a", 1, { dateTimeOriginal = 700, shutterSpeed = 0.01, aperture = 4, isoSpeedRating = 200, exposureBias = 0, pickStatus = 1 })
        b = photo("b", 2, { fileFormat = "VIDEO" })
    end)

    local function check(out)
        assert.are.same({ 700, 1, false }, { out[1].capture_seconds, out[1].flag, out[1].video })
        assert.are.same({ shutter_speed = 0.01, aperture = 4, iso = 200, bias = 0 }, out[1].exposure)
        assert.are.same({ false, false, 0, true }, { out[2].capture_seconds, out[2].exposure, out[2].flag, out[2].video })
    end

    it("reads it in the batch, and only when asked", function()
        local seen = {}
        local cat = helper.catalog({ batchGetRawMetadata = batch("raw", seen), batchGetFormattedMetadata = batch("formatted") })
        assert.is_nil(Photos.describePage(cat, { a, b }, { where = true })[1].capture_seconds)
        assert.is_nil(seen.shutterSpeed)
        check(Photos.describePage(cat, { a, b }, { light = true }))
        assert.are.equal(0, cat.reads)
    end)

    it("reads it photo by photo when the batch raises, inside gates", function()
        local cat = helper.catalog({ batchGetRawMetadata = function() error("batch failed") end })
        check(Photos.describePage(cat, { a, b }, { light = true }))
        assert.are.same({}, cat.insideGate)
    end)
end)

describe("get_selection in pages", function()
    it("goes on from offset, the active photo first, and says which page it is", function()
        local list = {}
        for i = 1, 5 do list[i] = { localIdentifier = i } end
        local lit
        import("LrDate").currentTime = function() return 0 end
        import("LrApplication").activeCatalog = function()
            return helper.catalog({ getTargetPhoto = function() return list[3] end, getTargetPhotos = function() return list end })
        end
        local Catalog = helper.load('Catalog', { Log = helper.log(), Develop = {}, Photos = { describePage = function(_, page, opts)
            local out = {}
            for i, p in ipairs(page) do out[i] = { uuid = p.localIdentifier } end
            lit = opts.light
            return out
        end } })
        assert.are.same({ count = 5, offset = 0, photos = { { uuid = 3 }, { uuid = 1 } } }, Catalog.getSelection({ max = 2 }))
        assert.is_false(lit)
        assert.are.same({ count = 5, offset = 2, photos = { { uuid = 2 }, { uuid = 4 } } }, Catalog.getSelection({ max = 2, offset = 2, light = true }))
        assert.is_true(lit)
        assert.are.same({}, Catalog.getSelection({ max = 2, offset = 9 }).photos)
        local none, err = Catalog.getSelection({ max = 2, offset = -1 })
        assert.is_nil(none)
        assert.are.equal("bad_request", err.code)
    end)
end)
