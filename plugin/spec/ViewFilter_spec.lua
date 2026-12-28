-- ViewFilter (issues #375, #370): the filter as data, set and read back, and the filmstrip's pages, on stubs.
local helper = require 'spec_helper'

describe("ViewFilter", function()
    local ViewFilter, catalog, filter, sent, selected, held, release

    before_each(function()
        filter, sent, selected, held, release = { filtersActive = false, minRating = 0, pick = "<nil>", odd = print, deep = { a = 1 } }, {}, { "p1" }, nil, true
        catalog = {
            getCurrentViewFilter = function()
                local copy = {}
                for k, v in pairs(filter) do copy[k] = v end
                return copy
            end,
            setViewFilter = function(_, f, ...)
                sent[#sent + 1] = { filter = f, bar = select("#", ...) > 0 and { (...) } or nil }
                for k, v in pairs(f) do filter[k] = v end
            end,
            getTargetPhoto = function() return selected[1] end,
            getTargetPhotos = function() return selected end,
            getMultipleSelectedOrAllPhotos = function() return #selected > 1 and selected or { "p1", "p2", "p3" } end,
        }
        import("LrApplication").activeCatalog = function() return catalog end
        ViewFilter = helper.load('ViewFilter', {
            Catalog = { exclusive = function(_, f) return f(function() return true end) end, heldView = function() return held end },
            DevelopSession = { waitFor = function(done) return done() end },
            Needs = { release = function(_, major, minor)
                if release then return true end
                return nil, { code = "feature_unavailable", message = major .. "." .. minor }
            end },
            Photos = { describePage = function(_, page) return page end },
        })
    end)

    it("reads what JSON can carry and leaves out fields without a value", function()
        assert.are.same({ filtersActive = false, minRating = 0, deep = { a = 1 } }, ViewFilter.read(catalog))
        catalog.getCurrentViewFilter = function() error("closed", 0) end
        local none, why = ViewFilter.read(catalog)
        assert.is_nil(none)
        assert.are.equal("closed", why)
    end)

    it("sets a filter, with both read, and passes show_bar only when asked", function()
        local r = ViewFilter.set({ filter = { filtersActive = true, minRating = 4 } })
        assert.are.equal(0, r.before.minRating)
        assert.are.equal(4, r.after.minRating)
        assert.is_nil(sent[1].bar)
        ViewFilter.set({ show_bar = false })
        assert.are.same({ false }, sent[2].bar)
        assert.are.equal(4, sent[2].filter.minRating)
    end)

    it("refuses the bar on an older Lightroom, and a call with nothing to do", function()
        release = false
        local _, err = ViewFilter.set({ filter = {}, show_bar = true })
        assert.are.equal("feature_unavailable", err.code)
        _, err = ViewFilter.set({})
        assert.are.equal("bad_request", err.code)
        assert.are.same({}, sent)
    end)

    it("gives Lightroom's error with the filter as it is, and sets nothing it could not read first", function()
        catalog.setViewFilter = function() error("no", 0) end
        local r = ViewFilter.set({ filter = { minRating = 4 } })
        assert.are.equal("no", r.write_error)
        assert.are.equal(0, r.after.minRating)
        catalog.getCurrentViewFilter = function() return nil end
        local _, err = ViewFilter.set({ filter = { minRating = 4 } })
        assert.are.equal("read_failed", err.code)
    end)

    it("pages the filmstrip, with one photo or none selected", function()
        assert.are.same({ selected_count = 1, count = 3, photos = { "p2" } }, ViewFilter.filmstrip({ offset = 1, limit = 1 }))
        selected = {}
        assert.are.same({ selected_count = 0, count = 3, photos = {} }, ViewFilter.filmstrip({ offset = 3, limit = 10 }))
    end)

    it("lists nothing with several selected, or while a batch has the view", function()
        selected = { "p1", "p2" }
        assert.are.same({ selected_count = 2 }, ViewFilter.filmstrip({}))
        held = {}
        local _, err = ViewFilter.filmstrip({})
        assert.are.equal("busy", err.code)
        _, err = ViewFilter.filmstrip({ limit = 501 })
        assert.are.equal("bad_request", err.code)
    end)
end)
