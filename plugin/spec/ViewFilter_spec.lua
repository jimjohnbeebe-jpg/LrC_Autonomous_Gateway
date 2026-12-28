-- ViewFilter (issues #375, #370): the filter as data, set and read back, and the filmstrip's pages, on stubs.
local helper = require 'spec_helper'

describe("ViewFilter", function()
    local ViewFilter, catalog, filter, sent, selected, held, release, now, shownAt, shown

    -- Lightroom shows `list` from `seconds` after now on.
    local function later(seconds, list) shownAt[#shownAt + 1] = { at = now + seconds, list = list } end
    local function photos(...)
        local out = {}
        for i, id in ipairs({ ... }) do out[i] = shown[id] end
        return out
    end

    before_each(function()
        filter, sent, selected, held, release = { filtersActive = false, minRating = 0, pick = "<nil>", odd = print, deep = { a = 1 } }, {}, { "p1" }, nil, true
        now, shown, shownAt = 0, {}, {}
        for id = 1, 3 do shown[id] = { localIdentifier = id, rating = 6 - id } end
        import("LrDate").currentTime = function() return now end
        later(0, photos(1, 2, 3))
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
            getMultipleSelectedOrAllPhotos = function()
                if #selected > 1 then return selected end
                local list
                for _, s in ipairs(shownAt) do if s.at <= now then list = s.list end end
                return list
            end,
            batchGetRawMetadata = function(_, page)
                local out = {}
                for _, p in ipairs(page) do out[p] = { rating = p.rating } end
                return out
            end,
        }
        import("LrApplication").activeCatalog = function() return catalog end
        ViewFilter = helper.load('ViewFilter', {
            Catalog = { exclusive = function(_, f) return f(function() return true end) end, heldView = function() return held end },
            DevelopSession = { waitFor = function(done, seconds)
                local t0 = now
                while now - t0 < seconds do
                    if done() then return true end
                    now = now + 0.1
                end
                return done()
            end },
            Needs = { release = function(_, major, minor)
                if release then return true end
                return nil, { code = "feature_unavailable", message = major .. "." .. minor }
            end },
            Photos = { describePage = function(_, page)
                local ids = {}
                for i, p in ipairs(page) do ids[i] = p.localIdentifier end
                return ids
            end },
        })
    end)

    it("puts a filter back that Lightroom turns off once more when it loads the source's own late", function()
        local mine, late = { filtersActive = true, minRating = 4 }, true
        local read = catalog.getCurrentViewFilter
        catalog.getCurrentViewFilter = function()
            if late and now >= 1 then late, filter.filtersActive = false, false end
            return read()
        end
        assert.is_true(ViewFilter.putBack(catalog, mine))
        assert.is_true(filter.filtersActive)
        assert.are.equal(2, #sent)
        catalog.setViewFilter = function() error("closed", 0) end
        filter.filtersActive = false
        assert.are.same({ false, "closed" }, { ViewFilter.putBack(catalog, mine) })
    end)

    it("reads the filter once it stays the same, and knows one that is on", function()
        local read = catalog.getCurrentViewFilter
        catalog.getCurrentViewFilter = function()
            if now >= 0.5 then filter.filtersActive = true end
            return read()
        end
        assert.is_true(ViewFilter.settled(catalog).filtersActive)
        assert.is_true(ViewFilter.isOn({ searchStringActive = true }))
        assert.is_false(ViewFilter.isOn({ filtersActive = false, minRating = 4 }))
        assert.is_false(ViewFilter.isOn(nil))
    end)

    it("reads what JSON can carry, texts as they are", function()
        assert.are.same({ filtersActive = false, minRating = 0, pick = "<nil>", deep = { a = 1 } }, ViewFilter.read(catalog))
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

    it("waits until the photos on show have changed and come to rest", function()
        later(2, photos(1))
        later(2.5, photos(1, 2))
        local r = ViewFilter.set({ filter = { filtersActive = true, minRating = 4, ratingOp = ">=" } })
        assert.are.equal("changed", r.list)
        assert.are.equal(2, r.on_show)
    end)

    it("says when they did not change or do not come to rest, and does not wait for a filter that is on already", function()
        local r = ViewFilter.set({ filter = { filtersActive = true, minRating = 1, ratingOp = ">=" } })
        assert.are.equal("unchanged", r.list)
        assert.are.equal(3, r.on_show)
        local t = now
        assert.is_nil(ViewFilter.set({ filter = { minRating = 1 } }).list)
        assert.are.equal(t, now)
        for i = 1, 40 do later(i * 0.5, i % 2 == 0 and photos(1) or photos(1, 2)) end
        assert.are.equal("moving", ViewFilter.set({ filter = { minRating = 3 } }).list)
        selected = photos(1, 2)
        assert.is_nil(ViewFilter.set({ filter = { minRating = 5 } }).list)
    end)

    it("reads the filmstrip again while its photos do not have the filter's stars, and says when that lasts", function()
        filter = { filtersActive = true, minRating = 5, ratingOp = "==" }
        later(3, photos(1))
        assert.are.same({ selected_count = 1, count = 1, photos = { 1 } }, ViewFilter.filmstrip({}))
        filter.minRating = 4
        assert.is_true(ViewFilter.filmstrip({}).unsettled)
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
        assert.are.same({ selected_count = 1, count = 3, photos = { 2 } }, ViewFilter.filmstrip({ offset = 1, limit = 1 }))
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
