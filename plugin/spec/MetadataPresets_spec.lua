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

    describe("create", function()
        local root, there, made, removed, opened
        local payload

        before_each(function()
            made, removed, there, opened = {}, {}, {}, nil
            import("LrPathUtils").leafName = function(p) return p:match("[^\\]+$") end
            import("LrPathUtils").child = function(a, b) return a .. "\\" .. b end
            import("LrFileUtils").exists = function(p) return there[p] or false end
            import("LrFileUtils").createAllDirectories = function(p) made[#made + 1] = p end
            import("LrFileUtils").delete = function(p) removed[#removed + 1] = p end
            root = io.open
            io.open = function(p, mode)
                opened = { path = p, mode = mode }
                return { write = function(self, s) opened.text = s; if opened.full then return nil, "disk full" end return self end, close = function() return true end }
            end
            payload = { dir = "C:\\x\\Metadata Presets", file = "New.lrtemplate", name = "New", text = "s = {}" }
        end)
        after_each(function() io.open = root end)

        it("writes a new file and answers the listing again", function()
            local r = MetadataPresets.create(payload)
            assert.are.same({ path = "C:\\x\\Metadata Presets\\New.lrtemplate", mode = "wb", text = "s = {}" }, opened)
            assert.are.equal(opened.path, r.path)
            assert.are.equal(2, #r.presets)
        end)

        it("never writes over a file, a listed name, or outside a Metadata Presets folder", function()
            local function code(change)
                local p = {}
                for k, v in pairs(payload) do p[k] = v end
                for k, v in pairs(change) do p[k] = v end
                return select(2, MetadataPresets.create(p)).code
            end
            there["C:\\x\\Metadata Presets\\Old.lrtemplate"] = "file"
            assert.are.equal("preset_exists", code({ file = "Old.lrtemplate" }))
            assert.are.equal("preset_exists", code({ name = "rights" }))
            assert.are.equal("bad_payload", code({ dir = "C:\\x" }))
            assert.are.equal("bad_payload", code({ file = "..\\New.lrtemplate" }))
            assert.are.equal("bad_payload", code({ file = "New.lua" }))
            assert.is_nil(opened)
        end)

        it("takes its own file away again when it could not be written", function()
            local open = io.open
            io.open = function(...) local fh = open(...); opened.full = true; return fh end
            assert.are.equal("write_failed", select(2, MetadataPresets.create(payload)).code)
            assert.are.same({ opened.path }, removed)
        end)
    end)
end)
