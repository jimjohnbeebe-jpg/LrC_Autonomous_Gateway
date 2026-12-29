-- get_active_sources (GitHub issue #326): each kind of source, no photo selected, and a batch that holds the view.
local helper = require 'spec_helper'

describe("Sources.active", function()
    local catalog, Sources, held, whileWaiting, filterRead

    -- A collection-like object; `gone` makes a getter raise, as an invalid folder does.
    local function object(class, id, name, more)
        local o = { localIdentifier = id, type = function() return class end, getName = function() return name end,
            getParent = function() return nil end, isSmartCollection = function() return false end }
        for k, v in pairs(more or {}) do o[k] = v end
        return o
    end

    before_each(function()
        held, whileWaiting = nil, function() end
        catalog = helper.catalog({ getTargetPhoto = function() return nil end, getTargetPhotos = function() return { 1, 2, 3 } end })
        catalog.kAllPhotos, catalog.kQuickCollectionIdentifier, catalog.kPreviousImport = "all_photos", "quick", "previous"
        import("LrApplication").activeCatalog = function() return catalog end
        local Transfer = { setPathOf = function(c) return c:getParent() and c:getParent():getName() or nil end }
        local Catalog = { heldView = function() return held end, exclusive = function(_, fn) whileWaiting(); return fn(function() return true end) end }
        filterRead = { minRating = 4 }
        Sources = helper.load('Sources', { Catalog = Catalog, Transfer = Transfer, ViewFilter = { read = function() return filterRead, not filterRead and "closed" or nil end } })
    end)

    local function kinds(sources)
        catalog.getActiveSources = function() return sources end
        local out = {}
        for i, s in ipairs(Sources.active().sources) do out[i] = s.kind end
        return out
    end

    it("gives a collection's id, name and set with no photo selected", function()
        local set = object("LrCollectionSet", 5, "2026")
        catalog.getActiveSources = function() return { object("LrCollection", 7, "Trip", { getParent = function() return set end }) } end
        assert.are.same({ selected_count = 0, sources = { { kind = "collection", id = 7, name = "Trip", set_path = "2026", smart = false } }, filter = { minRating = 4 } }, Sources.active())
        filterRead = nil
        assert.are.equal("closed", Sources.active().filter_error)
        assert.are.same({}, catalog.insideGate)
    end)

    it("names every kind", function()
        local smart = { isSmartCollection = function() return true end }
        assert.are.same({ "smart_collection", "collection_set" }, kinds({ object("LrCollection", 1, "S", smart), object("LrCollectionSet", 2, "T") }))
        assert.are.same({ "published_collection", "published_collection_set" }, kinds({ object("LrPublishedCollection", 3, "P"), object("LrPublishedCollectionSet", 4, "Q") }))
        assert.are.same({ "folder" }, kinds({ object("LrFolder", nil, "F", { getPath = function() return "D:\\F" end }) }))
        assert.are.same({ "all_photographs" }, kinds({ "all_photos" }))
        assert.are.same({ "quick_collection" }, kinds({ "quick" }))
        assert.are.same({ "previous_import" }, kinds({ "previous" }))
        assert.are.same({ "other" }, kinds({ "something new" }))
    end)

    it("says which source it could not read, and reads the others", function()
        local bad = object("LrFolder", nil, "F", { getPath = function() error("invalid folder") end })
        catalog.getActiveSources = function() return { bad, object("LrCollection", 7, "Trip") } end
        local sources = Sources.active().sources
        assert.are.equal("unreadable", sources[1].kind)
        assert.truthy(sources[1].error:find("invalid folder", 1, true))
        assert.are.equal("Trip", sources[2].name)
    end)

    it("reads anew each time, and the user's own source during a batch", function()
        assert.are.same({ "all_photographs" }, kinds({ "all_photos" }))
        assert.are.same({ "folder" }, kinds({ object("LrFolder", nil, "Tmp", { getPath = function() return "D:\\Tmp" end }) }))
        held = { sources = { object("LrCollection", 7, "Trip") }, active = {}, selection = { {}, {} } }
        local r = Sources.active()
        assert.are.equal("Trip", r.sources[1].name)
        assert.are.equal(2, r.selected_count)
        local view
        held, view = nil, held
        whileWaiting = function() held = view end -- the batch began while this read waited for the lock
        assert.are.equal("Trip", Sources.active().sources[1].name)
    end)

    it("fails with a code when Lightroom does not answer", function()
        catalog.getActiveSources = function() error("no") end
        local r, err = Sources.active()
        assert.is_nil(r)
        assert.are.equal("read_failed", err.code)
    end)
end)
