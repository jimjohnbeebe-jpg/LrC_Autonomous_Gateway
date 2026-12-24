-- MetadataPresets (issue #309): only a listed id is applied, `changes` lists only what differs, and the fields
-- lr_set_iptc reads stand in when the all-fields read raises.
local helper = require 'spec_helper'

describe("MetadataPresets", function()
    local MetadataPresets, lr

    before_each(function()
        lr = { applied = {}, fields = { title = "A", keywordTags = "x", model = { "n" } }, keywords = {}, raises = false }
        local photo = {
            getFormattedMetadata = function()
                if lr.raises or (lr.raisesAfter and #lr.applied > 0) then error("no") end
                local copy = {}
                for k, v in pairs(lr.fields) do copy[k] = v end
                return copy
            end,
            applyMetadataPreset = function(_, id)
                lr.applied[#lr.applied + 1] = id
                lr.fields.rightsUsageTerms = "ask"
                lr.keywords = { "Birds" }
            end,
        }
        import("LrApplication").metadataPresets = function() return { Rights = "P1", Basic = "P0" } end
        import("LrApplication").activeCatalog = function() return { withReadAccessDo = function(_, f) f() end } end
        MetadataPresets = helper.load('MetadataPresets', {
            Gate = { write = function(_, _, f) f(); return "executed" end },
            KeywordTree = { forget = function() end, ofPhoto = function() return { paths = { unpack(lr.keywords) } } end },
            Metadata = { textOf = function() return { title = "A" } end },
            Photos = { find = function() return photo, { uuid = "U1", filename = "a.nef" } end },
        })
    end)

    it("lists presets by name", function()
        assert.are.same({ { name = "Basic", id = "P0" }, { name = "Rights", id = "P1" } }, MetadataPresets.list().presets)
    end)

    it("refuses an id the listing does not hold", function()
        local r, err = MetadataPresets.apply({ photo_uuid = "U1", preset_id = "C:/x.lrtemplate" })
        assert.is_nil(r)
        assert.are.equal("unknown_preset", err.code)
        assert.are.same({}, lr.applied)
    end)

    it("answers only what differs", function()
        local r = MetadataPresets.apply({ photo_uuid = "U1", preset_id = "P1" })
        assert.are.same({ "P1" }, lr.applied)
        assert.is_nil(r.partial)
        assert.are.same({ { field = "keywords", before = {}, after = { "Birds" } },
            { field = "rightsUsageTerms", before = "", after = "ask" } }, r.changes)
    end)

    it("calls the read-back failed when only the second all-fields read raises", function()
        lr.raisesAfter, lr.fields.title = true, ""
        local r = MetadataPresets.apply({ photo_uuid = "U1", preset_id = "P1" })
        assert.is_truthy(r.after_error)
        local held = {}
        for _, c in ipairs(r.changes) do
            assert.are.equal("", c.after)
            held[c.field] = c.before
        end
        assert.are.equal("", held.title) -- an empty value is what the undo needs too
    end)

    it("falls back to the text fields when the all-fields read raises", function()
        lr.raises = true
        local r = MetadataPresets.apply({ photo_uuid = "U1", preset_id = "P1" })
        assert.is_true(r.partial)
        assert.are.same({ { field = "keywords", before = {}, after = { "Birds" } } }, r.changes)
    end)
end)
