-- ShowPhotos and QuickCollection (issues #358, #374). Lightroom is a fake with a clock that only sleep moves: a photo is on
-- show while its folder, or "ALL", is the source, unless `lr.hidden` names it, and only a photo on show can be selected.
local helper = require 'spec_helper'

describe("ShowPhotos.show", function()
    local lr, ShowPhotos, a, b, c

    local function photo(id, folder)
        return { localIdentifier = id, uuid = "U" .. id, folder = folder, raw = { uuid = "U" .. id } }
    end
    local function onShow(p)
        if lr.hidden[p.uuid] then return false end
        for _, s in ipairs(lr.sources) do if s == "ALL" or s.path == p.folder then return true end end
        return false
    end

    before_each(function()
        a, b, c = photo(1, "A"), photo(2, "A"), photo(3, "B")
        local folders = { A = { path = "A" }, B = { path = "B" } }
        lr = { now = 0, sources = { folders.A }, selected = { a }, hidden = {}, module = "library", views = {}, photos = { a, b, c } }
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        local view = import("LrApplicationView")
        view.getCurrentModuleName = function() return lr.module end
        view.switchToModule = function(m) lr.module = m end
        view.showView = function(name) lr.views[#lr.views + 1] = name end
        view.zoomToFit, view.zoomToFill = function() lr.views[#lr.views + 1] = "fit" end, function() end
        view.zoomToOneToOne = function() lr.views[#lr.views + 1] = "100" end
        import("LrDevelopController").revealPanel = function(name)
            if name ~= "Exposure" then error("no such panel", 0) end
            lr.panel = name
        end
        import("LrSelection").selectNone = function() lr.selected = {} end
        import("LrApplication").versionString = function() return "16.1" end
        local catalog = helper.catalog({
            getTargetPhoto = function() return lr.selected[1] end,
            getTargetPhotos = function() return lr.selected end,
            setSelectedPhotos = function(_, _, list)
                for _, p in ipairs(list) do if not onShow(p) then return end end
                lr.selected = list
            end,
            getFolderByPath = function(_, path) return folders[path] end,
            getCollectionByLocalIdentifier = function() return nil end,
            batchGetRawMetadata = function(_, list)
                local out = {}
                for _, p in ipairs(list) do out[p] = p.raw end
                return out
            end,
        })
        catalog.kAllPhotos = "ALL"
        catalog.getMultipleSelectedOrAllPhotos = function()
            if #lr.selected > 1 then return lr.selected end
            local out = {}
            for _, p in ipairs(lr.photos) do if onShow(p) then out[#out + 1] = p end end
            return out
        end
        catalog.getCurrentViewFilter = function()
            if lr.filterFails then error("closed", 0) end
            return { filtersActive = next(lr.hidden) ~= nil or lr.on == true, minRating = lr.on ~= nil and 4 or nil, over = lr.sources[1] == "ALL" and "ALL" or lr.sources[1].path }
        end
        -- lr.on: the user's own filter; another source opens with it off, and so does the way back.
        catalog.setViewFilter = function(_, f) if not lr.refuses then lr.on = f.filtersActive end end
        catalog.getActiveSources = function() return lr.sources end
        catalog.setActiveSources = function(_, s)
            if lr.on ~= nil and s[1] ~= lr.sources[1] then lr.on = false end
            lr.sources, lr.selected = s, {}
        end
        import("LrApplication").activeCatalog = function() return catalog end
        local stubs = {
            Log = helper.log(), Folders = {},
            Photos = { find = function(_, uuid)
                for _, p in ipairs(lr.photos) do if p.uuid == uuid then return p, { uuid = uuid, filename = uuid .. ".NEF" } end end
                return nil, { code = "unknown_photo" }
            end },
            Develop = { MODULE_WAIT_SECONDS = 5, toDevelop = function()
                if lr.stuck then return { code = "not_in_develop" } end
                lr.module = "develop"
            end },
            Sources = { describe = function(_, s) return s end },
        }
        stubs.Catalog = helper.load('Catalog', stubs)
        stubs.DevelopSession = helper.load('DevelopSession', stubs)
        stubs.Needs = helper.load('Needs', stubs)
        stubs.ViewFilter = helper.load('ViewFilter', stubs)
        ShowPhotos = helper.load('ShowPhotos', stubs)
    end)

    it("selects photos in the open source, the first one active, and says what was selected before", function()
        local r = ShowPhotos.show({ uuids = { "U2", "U1", "U2" }, view = "grid" })
        assert.are.same({ "U2", "U1" }, r.shown)
        assert.are.same({}, r.hidden)
        assert.is_true(r.selected)
        assert.are.equal(b, lr.selected[1])
        assert.are.same({ "U1" }, r.before.uuids)
        assert.are.equal("U2", r.after.active)
        assert.is_false(r.switched)
        assert.are.same({ "grid", "grid" }, lr.views)
    end)

    it("leaves Compare, which shows only its own photos, for the grid before it selects", function()
        local view, all = import("LrApplicationView"), import("LrApplication").activeCatalog()
        local shown, inCompare = all.getMultipleSelectedOrAllPhotos, true
        all.getMultipleSelectedOrAllPhotos = function() return inCompare and { c } or shown() end
        local showView = view.showView
        view.showView = function(name) inCompare = name == "compare"; showView(name) end
        local r = ShowPhotos.show({ uuids = { "U1", "U2" }, view = "survey" })
        assert.are.same({ "U1", "U2" }, r.shown)
        assert.are.same({ "grid", "survey" }, lr.views)
        inCompare = true
        r = ShowPhotos.show({ uuids = { "U1" } })
        assert.are.same({ "U1" }, r.shown)
        assert.is_true(r.to_grid)
        assert.is_false(r.switched)
    end)

    it("goes to All Photographs for a photo outside the open source, but not when the call named the source", function()
        local r = ShowPhotos.show({ uuids = { "U1", "U3" } })
        assert.are.same({ "U1", "U3" }, r.shown)
        assert.is_true(r.switched)
        assert.are.equal("ALL", lr.sources[1])
        r = ShowPhotos.show({ uuids = { "U1", "U3" }, source = { kind = "folder", path = "B" } })
        assert.are.same({ "U3" }, r.shown)
        assert.are.same({ { uuid = "U1", filename = "U1.NEF", why = "not_showing" } }, r.hidden)
        assert.are.same({ c }, lr.selected)
    end)

    it("names photos a filter or a collapsed stack hides, selects the rest and stays in the open source", function()
        lr.hidden = { U1 = true }
        a.raw.isInStackInFolder, a.raw.stackInFolderIsCollapsed, a.raw.stackPositionInFolder = true, true, 2
        local r = ShowPhotos.show({ uuids = { "U1", "U2" } })
        assert.are.same({ "U2" }, r.shown)
        assert.are.equal("collapsed_stack", r.hidden[1].why)
        assert.are.equal("A", lr.sources[1].path)
        assert.is_false(r.switched)
    end)

    it("reads the filter where the hidden photos were last looked for, and only when some are hidden", function()
        assert.is_nil(ShowPhotos.show({ uuids = { "U1" } }).filter)
        lr.hidden = { U3 = true }
        local r = ShowPhotos.show({ uuids = { "U3" } })
        assert.are.same({ filtersActive = true, over = "ALL" }, r.filter)
        assert.is_true(r.searched_all)
        assert.are.equal("A", lr.sources[1].path)
        r = ShowPhotos.show({ uuids = { "U3" }, source = { kind = "folder", path = "B" } })
        assert.are.same({ filtersActive = true, over = "B" }, r.filter)
        assert.is_nil(r.searched_all)
        r = ShowPhotos.show({ uuids = { "U3" }, source = { kind = "all_photographs" } })
        assert.is_true(r.searched_all)
        assert.are.equal("ALL", r.filter.over)
        lr.filterFails = true
        r = ShowPhotos.show({ uuids = { "U3" } })
        assert.is_nil(r.filter)
        assert.are.equal("closed", r.filter_error)
    end)

    it("turns the user's filter on again when it goes back, and names it off when it stays elsewhere", function()
        lr.on = true
        local r = ShowPhotos.show({ uuids = { "U1" }, source = { kind = "folder", path = "B" } })
        assert.are.same({}, r.shown)
        assert.is_true(r.put_back)
        assert.is_true(r.filter_back)
        assert.is_true(lr.on)
        assert.are.same({ a }, lr.selected)
        r = ShowPhotos.show({ uuids = { "U3" } })
        assert.are.same({ "U3" }, r.shown)
        assert.is_true(r.before.filter.filtersActive)
        assert.is_false(r.after.filter.filtersActive)
        assert.is_nil(r.filter_back)
        lr.sources, lr.on, lr.refuses = { { path = "A" } }, true, true
        r = ShowPhotos.show({ uuids = { "U1" }, source = { kind = "folder", path = "B" } })
        assert.is_false(r.filter_back)
    end)

    it("stays in All Photographs when that is open, so that the filter there stays on", function()
        lr.sources, lr.on, lr.hidden = { "ALL" }, true, { U3 = true }
        local r = ShowPhotos.show({ uuids = { "U3" } })
        assert.is_true(r.searched_all)
        assert.is_true(r.filter.filtersActive)
        assert.is_true(lr.on)
        assert.is_true(r.put_back)
    end)

    it("puts the view back when none of the photos can be shown", function()
        lr.hidden = { U3 = true }
        local r = ShowPhotos.show({ uuids = { "U3" }, view = "survey" })
        assert.are.same({}, r.shown)
        assert.is_true(r.put_back)
        assert.are.same({ a }, lr.selected)
        assert.are.equal("A", lr.sources[1].path)
        assert.are.same({ "grid" }, lr.views)
    end)

    it("leaves nothing selected when asked, in the source it opens", function()
        local r = ShowPhotos.show({ select_none = true, source = { kind = "folder", path = "B" } })
        assert.is_true(r.selected)
        assert.are.same({}, lr.selected)
        assert.are.equal(0, r.after.selected_count)
        assert.is_nil(r.shown)
        assert.are.equal("bad_request", select(2, ShowPhotos.show({ select_none = true, uuids = { "U1" } })).code)
    end)

    it("refuses an unknown photo, folder, collection, view and zoom before it moves anything", function()
        for code, payload in pairs({ unknown_photo = { uuids = { "U1", "none" } }, unknown_folder = { source = { kind = "folder", path = "Z" } },
            unknown_collection = { source = { kind = "collection", id = 9 } }, bad_request = { view = "map" } }) do
            local r, err = ShowPhotos.show(payload)
            assert.is_nil(r)
            assert.are.equal(code, err.code)
        end
        assert.are.equal("bad_request", select(2, ShowPhotos.show({})).code)
        import("LrApplicationView").zoomToFill = nil
        assert.are.equal("feature_unavailable", select(2, ShowPhotos.show({ uuids = { "U2" }, zoom = "fit" })).code)
        assert.are.same({ a }, lr.selected)
    end)

    it("opens Develop on the panel of a slider, trying its names in turn", function()
        local r = ShowPhotos.show({ uuids = { "U2" }, reveal = { "Exposure2012", "Exposure" }, zoom = "100" })
        assert.are.equal("develop", lr.module)
        assert.are.equal("Exposure", r.revealed)
        assert.is_nil(r.reveal_error)
        assert.are.same({ "100" }, lr.views)
        r = ShowPhotos.show({ reveal = { "Nope" } })
        assert.are.equal("no such panel", r.reveal_error)
        lr.stuck = true
        assert.are.equal("not_in_develop", select(2, ShowPhotos.show({ uuids = { "U1" }, view = "before_after" })).code)
    end)
end)

describe("QuickCollection.change", function()
    local QuickCollection, catalog, calls, gate
    before_each(function()
        calls, gate = {}, {}
        catalog = {
            addToQuickCollection = function(_, p) calls[#calls + 1] = { "add", #p } end,
            removeFromQuickCollection = function(_, p) calls[#calls + 1] = { "remove", #p } end,
        }
        import("LrApplication").activeCatalog = function() return catalog end
        import("LrApplication").versionString = function() return "16.0" end
        local stubs = {
            Gate = { run = function(_, _, f) if gate.busy then error("busy", 0) end f() end },
            Photos = { find = function(_, uuid) if uuid == "none" then return nil, { code = "unknown_photo" } end return {}, { uuid = uuid } end },
        }
        stubs.Needs = helper.load('Needs', stubs)
        QuickCollection = helper.load('QuickCollection', stubs)
    end)

    it("adds and removes what it finds and names what it does not", function()
        assert.are.same({ sent = { "A", "B" }, not_found = { "none" }, returned = "nil" }, QuickCollection.change({ uuids = { "A", "none", "B" } }))
        QuickCollection.change({ uuids = { "A" }, remove = true })
        assert.are.same({ { "add", 2 }, { "remove", 1 } }, calls)
        gate.busy = true
        assert.are.equal("busy", QuickCollection.change({ uuids = { "A" } }).write_error)
    end)

    it("is refused before 16.1, with nothing written", function()
        catalog.removeFromQuickCollection = nil
        assert.are.equal("feature_unavailable", select(2, QuickCollection.change({ uuids = { "A" } })).code)
        assert.are.same({}, calls)
    end)
end)
