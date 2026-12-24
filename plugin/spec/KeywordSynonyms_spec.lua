-- KeywordEdit.setSynonyms (issue #309): a stale list is refused, an unchanged one is not written, the list is read back.
local helper = require 'spec_helper'

describe("KeywordEdit.setSynonyms", function()
    local KeywordEdit, lr

    before_each(function()
        lr = { synonyms = { "Ardea", "Reiher" }, writes = 0, takes = true }
        local keyword = {
            getSynonyms = function() return lr.synonyms end,
            setAttributes = function(_, a)
                lr.writes = lr.writes + 1
                if lr.takes then lr.synonyms = a.synonyms end
                return lr.takes
            end,
        }
        import("LrApplication").activeCatalog = function() return {} end
        KeywordEdit = helper.load('KeywordEdit', {
            Gate = { run = function(_, _, f) if lr.meanwhile then lr.synonyms = lr.meanwhile end; f() end },
            KeywordTree = { fold = string.lower, split = function(p) return { p } end, find = function() return keyword end,
                pathOf = function() return "Heron" end, join = table.concat },
        })
    end)

    local function set(expect, synonyms) return KeywordEdit.setSynonyms({ path = "Heron", expect = expect, synonyms = synonyms }) end

    it("refuses a list that changed since it was read", function()
        local r, err = set({ "Ardea" }, {})
        assert.is_nil(r)
        assert.are.equal("synonyms_changed", err.code)
        assert.are.equal(0, lr.writes)
    end)

    it("refuses a list that changed while the write gate was waited for", function()
        lr.meanwhile = { "Ardea", "Reiher", "UserAdded" }
        local r, err = set({ "Ardea", "Reiher" }, { "Heron" })
        assert.is_nil(r)
        assert.are.equal("synonyms_changed", err.code)
        assert.are.equal(0, lr.writes)
    end)

    it("writes nothing when the names are already held, case and order aside", function()
        local r = set({ "reiher", "ardea" }, { "REIHER", "Ardea" })
        assert.are.equal(0, lr.writes)
        assert.are.same(r.before, r.after)
    end)

    it("writes and reads back", function()
        local r = set({ "Ardea", "Reiher" }, {})
        assert.are.same({ "Ardea", "Reiher" }, r.before)
        assert.are.same({}, r.after)
        assert.is_nil(r.write_error)
    end)

    it("reports a refusal as write_error", function()
        lr.takes = false
        local r = set({ "Ardea", "Reiher" }, { "Heron" })
        assert.is_truthy(r.write_error)
        assert.are.same({ "Ardea", "Reiher" }, r.after)
    end)
end)
