-- Issue #309: search_photos' nested union, get_metadata's catalog guard and get_catalog_info.
local helper = require 'spec_helper'

describe("Library.searchPhotos with a union", function()
    local Library, seen

    before_each(function()
        seen = nil
        import("LrApplication").activeCatalog = function()
            return { findPhotos = function(_, args) seen = args.searchDesc; return {} end }
        end
        Library = helper.load('Library', { Photos = { describePage = function() return {} end }, KeywordTree = {}, Gate = {} })
    end)

    it("hands findPhotos the union as one entry of the intersection", function()
        local rating, a = { criteria = "rating", operation = "==", value = 3 }, { criteria = "filename", operation = "any", value = "a.NEF" }
        assert.are.equal(0, Library.searchPhotos({ criteria = { rating, { combine = "union", entries = { a } } } }).count)
        assert.are.same({ combine = "intersect", rating, { combine = "union", a } }, seen)
    end)

    it("refuses another combine, an empty union and an entry that is no criterion", function()
        for _, bad in ipairs({ { combine = "exclude", entries = { {} } }, { combine = "union", entries = {} }, { combine = "union" },
            { combine = "union", entries = { { value = 1 } } } }) do
            local r, err = Library.searchPhotos({ criteria = { bad } })
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
        assert.is_nil(seen)
    end)

    it("takes a published collection's id, and no published set's", function()
        local kind = "LrPublishedCollection"
        import("LrApplication").activeCatalog = function()
            return {
                getCollectionByLocalIdentifier = function() return nil end,
                getPublishedCollectionByLocalIdentifier = function(_, id)
                    return id == 5 and { type = function() return kind end, getPhotos = function() return { {}, {} } end } or nil
                end,
                withReadAccessDo = function(_, fn) fn() end,
            }
        end
        assert.are.equal(2, Library.searchPhotos({ collection_id = 5 }).count)
        kind = "LrPublishedCollectionSet"
        for _, id in ipairs({ 5, 6 }) do assert.are.equal("unknown_collection", select(2, Library.searchPhotos({ collection_id = id })).code) end
    end)
end)

describe("Metadata.getMetadata and the catalog", function()
    local Metadata, looked, row

    before_each(function()
        looked = 0
        row = { path = "D:\\a.NEF", lastEditTime = 12.5, dateTimeOriginal = 99.25 }
        local photo = {}
        import("LrApplication").activeCatalog = function()
            return {
                getPath = function() return "D:\\Cat\\Main.lrcat" end,
                batchGetRawMetadata = function() return { [photo] = row } end,
                batchGetFormattedMetadata = function() return {} end,
            }
        end
        Metadata = helper.load('Metadata', {
            Photos = { find = function() looked = looked + 1; return photo, { uuid = "U1" } end, labelName = function() return "none" end, position = function() return nil end,
                exposureFrom = helper.load('Photos', { Log = helper.log() }).exposureFrom },
            KeywordTree = { listed = function() return { paths = {} } end, fold = string.lower },
            Needs = { release = function() return nil end }, Gate = {}, Log = helper.log(),
        })
    end)

    it("gives the last edit and the catalog's path", function()
        local r = Metadata.getMetadata({ photo_uuid = "U1", expect_catalog = "d:\\cat\\main.lrcat" })
        assert.are.equal(12.5, r.last_edit)
        assert.are.equal("D:\\Cat\\Main.lrcat", r.catalog_path)
    end)

    it("gives the capture time in seconds, and false for a photo without one", function()
        assert.are.equal(99.25, Metadata.getMetadata({ photo_uuid = "U1" }).capture_seconds)
        row.dateTimeOriginal = nil
        assert.is_false(Metadata.getMetadata({ photo_uuid = "U1" }).capture_seconds)
    end)

    it("gives the exposure settings as numbers, a missing one left out, false for none", function()
        row.shutterSpeed, row.aperture, row.exposureBias = 0.5, 9, -3
        assert.are.same({ shutter_speed = 0.5, aperture = 9, bias = -3 }, Metadata.getMetadata({ photo_uuid = "U1" }).exposure)
        row.shutterSpeed, row.aperture, row.exposureBias = nil, nil, nil
        assert.is_false(Metadata.getMetadata({ photo_uuid = "U1" }).exposure)
    end)

    it("refuses another catalog before it looks for the photo", function()
        local r, err = Metadata.getMetadata({ photo_uuid = "U1", expect_catalog = "D:\\Other.lrcat" })
        assert.is_nil(r)
        assert.are.equal("wrong_catalog", err.code)
        assert.are.equal(0, looked)
    end)
end)

describe("Photos.recordsHistory", function()
    it("gives the setting, and nil where Lightroom has no such call or raises", function()
        local Photos = helper.load('Photos', { Log = helper.log() })
        assert.is_true(Photos.recordsHistory({ getRecordDevelopHistory = function() return true end }))
        assert.is_false(Photos.recordsHistory({ getRecordDevelopHistory = function() return false end }))
        assert.is_nil(Photos.recordsHistory({}))
        assert.is_nil(Photos.recordsHistory({ getRecordDevelopHistory = function() error("no") end }))
    end)
end)

describe("CatalogInfo.get", function()
    it("gives the path and says which later features this Lightroom lacks", function()
        import("LrApplication").activeCatalog = function() return { getPath = function() return "D:\\Main.lrcat" end, deleteAllEmptyMasks = function() end } end
        import("LrApplication").versionTable = function() return { major = 14, minor = 0 } end
        import("LrApplication").versionString = function() return "14.0" end
        helper.load('Needs')
        local info = helper.load('CatalogInfo', { Photos = { recordsHistory = function() return false end } }).get()
        assert.is_false(info.record_history)
        assert.are.equal("D:\\Main.lrcat", info.path)
        assert.are.equal(11, #info.features)
        local by = {}
        for _, f in ipairs(info.features) do by[f.feature] = f end
        assert.is_true(by["Deleting empty masks"].available)
        assert.is_nil(by["Deleting empty masks"].reason)
        assert.is_true(by["Computing an AI mask"].available)
        assert.is_false(by["AI Denoise"].available)
        assert.truthy(by["AI Denoise"].reason:find("needs Lightroom Classic 14.5 or later", 1, true))
        assert.is_false(by["Reflection removal"].available)
        assert.truthy(by["Reflection removal"].reason:find("needs Lightroom Classic 14.5 or later", 1, true))
    end)
end)
