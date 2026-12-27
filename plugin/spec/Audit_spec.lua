-- Issue #309 group 4: audit_photos (Audit.lua) reads facts, leaves out what it could not read, and stops on time.
local helper = require 'spec_helper'

local WATCH = { ids = {}, table = "Masks", id = "ID", masks = "Parts", digest = "Digest", error = "Error", what = "What", image = "AI" }
local ALL = { "original", "smart_preview", "rights", "alt_text", "gps", "ai_masks" }

describe("Audit.photos", function()
    local Audit, photos, catalog, clock, release

    local function photo(uuid, raw, formatted, settings)
        local p = { localIdentifier = #photos + 1, raw = { uuid = uuid, isVirtualCopy = false, fileFormat = "RAW", path = "D:\\" .. uuid, smartPreviewInfo = {} },
            formatted = { fileName = uuid .. ".NEF", copyright = "", rightsUsageTerms = " ", altTextAccessibility = "A hill" } }
        for k, v in pairs(raw or {}) do p.raw[k] = v end
        for k, v in pairs(formatted or {}) do p.formatted[k] = v end
        p.getDevelopSettings = function() if settings == "raises" then error("no settings") end return settings or {} end
        photos[#photos + 1] = p
        return p
    end

    before_each(function()
        photos, clock, release = {}, 0, true
        local function batch(field)
            return function(_, list, keys)
                local out = {}
                for _, p in ipairs(list) do
                    if p.raises then error("bad photo") end
                    if not p.gone then
                        out[p] = {}
                        for _, k in ipairs(keys) do out[p][k] = p[field][k] end
                    end
                end
                return out
            end
        end
        catalog = helper.catalog({
            getAllPhotos = function() return photos end,
            batchGetRawMetadata = batch("raw"), batchGetFormattedMetadata = batch("formatted"),
            getPath = function() return "C:\\Main.lrcat" end,
        })
        import("LrApplication").activeCatalog = function() return catalog end
        import("LrDate").currentTime = function() return clock end
        import("LrFileUtils").exists = function(path) return path ~= "D:\\LOST" and "file" or false end
        Audit = helper.load('Audit', {
            Log = helper.log(),
            Metadata = { altTextKey = function() return release and "altTextAccessibility" or nil end },
            Pending = helper.load('Pending'),
            Photos = { position = function(v) return type(v) == "table" and v.latitude and v or nil end },
            SmartPreviews = helper.load('SmartPreviews'),
        })
    end)

    local function run(args)
        local payload = { offset = 0, limit = 100, seconds = 5, reads = ALL, watch = WATCH }
        for k, v in pairs(args or {}) do payload[k] = v end
        return Audit.photos(payload)
    end

    it("reads every fact, outside the read gate but for the develop settings, and sends no position, and a path only for a missing file", function()
        photo("LOST", { smartPreviewInfo = { smartPreviewPath = "p" }, gps = { latitude = 1, longitude = 2 } }, { copyright = "Jim" }, {
            Masks = { { Parts = { { What = "AI", Digest = "d" }, { What = "AI" }, { What = "AI", Error = 1 }, { What = "Paint" } } } } })
        photo("B", { isVirtualCopy = true }, { copyName = "Copy 1" })
        local r = run()
        assert.are.equal("C:\\Main.lrcat", r.catalog_path)
        assert.are.equal(2, r.count)
        assert.are.same({ uuid = "LOST", filename = "LOST.NEF", virtual_copy = false, original = false, path = "D:\\LOST", smart_preview = "present",
            copyright = true, usage_terms = false, alt_text = true, gps = true, ai_pending = 1, ai_failed = 1 }, r.photos[1])
        assert.are.same({ uuid = "B", filename = "B.NEF", copy_name = "Copy 1", virtual_copy = true, original = true, smart_preview = "absent",
            copyright = false, usage_terms = false, alt_text = true, gps = false, ai_pending = 0, ai_failed = 0 }, r.photos[2])
        assert.are.same({}, catalog.insideGate)
    end)

    it("reads only what is asked for, and leaves a fact it could not read out", function()
        photo("A", nil, nil, "raises")
        photo("V", { fileFormat = "VIDEO" })
        assert.are.same({ uuid = "A", filename = "A.NEF", virtual_copy = false }, run({ reads = { "ai_masks" } }).photos[1])
        assert.are.same({ uuid = "V", filename = "V.NEF", virtual_copy = false, video = true }, run({ reads = { "ai_masks", "smart_preview" } }).photos[2])
        assert.are.same({ uuid = "A", filename = "A.NEF", virtual_copy = false, path = "D:\\A" }, run({ reads = { "path" } }).photos[1])
        release = false
        assert.is_nil(run({ reads = { "alt_text" } }).photos[1].alt_text)
    end)

    it("loses one row, not the page, to a photo that cannot be read", function()
        photo("A")
        photo("BAD").raises = true
        photo("GONE").gone = true
        photo("D")
        local r = run({ reads = {} })
        assert.are.same({ "A", nil, nil, "D" }, { r.photos[1].uuid, r.photos[2].uuid, r.photos[3].uuid, r.photos[4].uuid })
        assert.is_true(r.photos[2].unreadable)
        assert.is_true(r.photos[3].unreadable)
    end)

    it("pages, and stops when its seconds are over but not before one photo", function()
        for i = 1, 5 do photo("P" .. i) end
        local r = run({ offset = 1, limit = 2, reads = {} })
        assert.are.same({ "P2", "P3" }, { r.photos[1].uuid, r.photos[2].uuid })
        assert.are.equal(2, #r.photos)
        assert.are.same({}, run({ offset = 5 }).photos)
        import("LrDate").currentTime = function() clock = clock + 3 return clock end
        assert.are.equal(1, #run().photos)
    end)

    it("refuses arguments it does not know", function()
        for _, bad in ipairs({ { offset = -1 }, { limit = 1001 }, { seconds = 21 }, { reads = { "position" } }, { watch = "x" } }) do
            local r, err = run(bad)
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
    end)
end)
