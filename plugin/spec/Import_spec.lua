-- Import.photo's stack_with (plugin 1.9.0, issue #139): the photo to stack with is found outside the write
-- gate, the file is added below it, and its stack is read back; an unknown uuid imports nothing. The catalog is
-- spec_helper's read-gate spy; Gate, Photos and Metadata are stand-ins. With metadata_preset and develop_preset (issue #353)
-- both reach addPhoto, an unknown one imports nothing, and a photo in the catalog is left alone.
local helper = require 'spec_helper'

describe("Import.photo", function()
    local Import, catalog, added, stackRead
    local STUBS = { "Gate", "KeywordTree", "Metadata", "MetadataPresets", "Photos" }

    before_each(function()
        added, stackRead = {}, { position = 2, count = 2, collapsed = false, top_uuid = "uuid-top" }
        local photos = { ["uuid-top"] = { id = "top" } }
        catalog = helper.catalog({
            findPhotoByUuid = function(_, uuid) return photos[uuid] end,
            findPhotoByPath = function(_, path) return path == "C:\\in\\held.NEF" and { id = "held" } or nil end,
            addPhoto = function(_, path, stackWith, position, metadataPreset, developPreset)
                added[#added + 1] = { path = path, stack_with = stackWith, position = position, metadata = metadataPreset, develop = developPreset }
                return { id = path }
            end,
        })
        helper.sdk.LrApplication = { activeCatalog = function() return catalog end,
            developPresetByUuid = function(uuid) return uuid == "DEV-1" and { name = "Warm" } or nil end }
        helper.sdk.LrFileUtils = { exists = function() return "file" end }
        Import = helper.load('Import', {
            Gate = { write = function(_, _, fn) fn(); return "executed" end },
            KeywordTree = { forget = function() end },
            Photos = { describe = function(_, photo) return { uuid = "uuid-" .. photo.id, filename = photo.id } end },
            MetadataPresets = { list = function() return { presets = { { name = "Rights", id = "META-1" } } } end },
            Metadata = { stackOf = function() return stackRead end },
        })
    end)

    after_each(function()
        for _, m in ipairs(STUBS) do package.loaded[m] = nil end
    end)

    it("adds the file in place, with no stack, without stack_with", function()
        local r = Import.photo({ path = "C:\\in\\a.NEF" })
        assert.are.same({ { path = "C:\\in\\a.NEF" } }, added)
        assert.are.equal("imported", r.status)
        assert.is_nil(r.stack)
    end)

    it("adds the file below the photo it names and returns the stack read back", function()
        local r = Import.photo({ path = "C:\\in\\b.NEF", stack_with = "uuid-top" })
        assert.are.same({ { path = "C:\\in\\b.NEF", stack_with = { id = "top" }, position = "below" } }, added)
        assert.are.same(stackRead, r.stack)
        assert.are.same({}, catalog.insideGate)
    end)

    it("adds the file above the photo when asked, and takes no other word (issue #398)", function()
        Import.photo({ path = "C:\\in\\b.tif", stack_with = "uuid-top", stack_position = "above" })
        assert.are.equal("above", added[1].position)
        local _, bad = Import.photo({ path = "C:\\in\\b.tif", stack_with = "uuid-top", stack_position = "beside" })
        assert.are.equal("bad_request", bad.code)
        assert.are.equal(1, #added)
    end)

    it("keeps a stack read back as false (Lightroom put it in none)", function()
        stackRead = false
        assert.are.equal(false, Import.photo({ path = "C:\\in\\b.NEF", stack_with = "uuid-top" }).stack)
    end)

    it("imports nothing when no photo has that uuid, or stack_with is empty", function()
        local r, err = Import.photo({ path = "C:\\in\\b.NEF", stack_with = "uuid-gone" })
        assert.is_nil(r)
        assert.are.equal("unknown_photo", err.code)
        local _, bad = Import.photo({ path = "C:\\in\\b.NEF", stack_with = "" })
        assert.are.equal("bad_request", bad.code)
        assert.are.same({}, added)
    end)

    it("passes both presets on, with a stack and without one", function()
        assert.are.equal("imported", Import.photo({ path = "C:\\in\\a.NEF", metadata_preset = "META-1", develop_preset = "DEV-1" }).status)
        Import.photo({ path = "C:\\in\\b.NEF", stack_with = "uuid-top", develop_preset = "DEV-1" })
        assert.are.same({ { path = "C:\\in\\a.NEF", metadata = "META-1", develop = "DEV-1" },
            { path = "C:\\in\\b.NEF", stack_with = { id = "top" }, position = "below", develop = "DEV-1" } }, added)
    end)

    it("imports nothing with a preset Lightroom does not have", function()
        for _, bad in ipairs({ { metadata_preset = "GONE" }, { develop_preset = "GONE" } }) do
            bad.path = "C:\\in\\a.NEF"
            local r, err = Import.photo(bad)
            assert.is_nil(r)
            assert.are.equal("unknown_preset", err.code)
        end
        assert.are.same({}, added)
    end)

    it("changes nothing on a photo the catalog holds", function()
        assert.are.equal("already", Import.photo({ path = "C:\\in\\held.NEF", metadata_preset = "META-1", develop_preset = "DEV-1" }).status)
        assert.are.same({}, added)
    end)

    it("answers the engine's question with the preset, not the path", function()
        local _, err = Import.photo({ path = "", metadata_preset = "", develop_preset = "" })
        assert.are.equal("bad_request", err.code)
        assert.is_truthy(err.message:find("metadata_preset must be", 1, true))
    end)
end)
