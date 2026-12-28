-- Folders.of and its two callers: DevelopSession.withPhoto (a photo outside the current source) and Remove.photos
-- (issue #286). Lightroom is a fake with a clock that only sleep moves: a photo can be selected only while a source
-- that holds it is active, and `lr.all_ready` / `lr.folder_ready` say from when on such a source takes a selection.
local helper = require 'spec_helper'

describe("a photo's own folder as the source", function()
    local lr, Catalog, DevelopSession, Folders, Remove

    local function photo(id, folder)
        return { localIdentifier = id, uuid = "U" .. id, path = folder .. "/" .. id .. ".NEF", folder = folder,
            getRawMetadata = function(p, key) return p[key] end }
    end

    -- Which photos the active source shows, and only once that source is ready.
    local function shows(p)
        local source = lr.sources[1]
        if source == "ALL" then return lr.now - lr.switched_at >= lr.all_ready end
        for _, s in ipairs(lr.sources) do
            if s.path == p.folder then return lr.now - lr.switched_at >= lr.folder_ready and not lr.hidden end
        end
        return false
    end

    before_each(function()
        lr = { now = 0, switched_at = 0, all_ready = 0, folder_ready = 0, switches = {}, selected = {}, on_disk = {}, catalog_folders = {}, removed = nil, module = "library" }
        local start = { path = "C:/start" }
        lr.sources = { start }
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        import("LrPathUtils").parent = function(p) return p:match("^(.*)/[^/]*$") end
        import("LrFileUtils").exists = function(p) return lr.on_disk[p] or false end
        local view = import("LrApplicationView")
        view.getCurrentModuleName = function() return lr.module end
        view.switchToModule = function(m) lr.module = m end
        view.gridView = function() end
        local selection = import("LrSelection")
        selection.selectNone = function() lr.selected = {} end
        selection.removeFromCatalog = function() lr.removed = lr.selected end
        import("LrApplication").versionString = function() return "15.6" end
        lr.catalog = helper.catalog({
            batchGetRawMetadata = function(_, list)
                local out = {}
                for _, p in ipairs(list) do
                    local gone = false
                    for _, r in ipairs(lr.removed or {}) do gone = gone or r == p end
                    if not gone then out[p] = { path = p.path, uuid = p.uuid, virtualCopies = p.copies } end
                end
                return out
            end,
            getFolderByPath = function(_, path) return lr.catalog_folders[path] end,
            getTargetPhoto = function() return lr.selected[1] end,
            getTargetPhotos = function() return lr.selected end,
            setSelectedPhotos = function(_, _, list)
                for _, p in ipairs(list) do if not shows(p) then return end end
                lr.selected = list
                if lr.extra then lr.selected = { list[1], lr.extra } end
            end,
        })
        lr.catalog.kAllPhotos = "ALL"
        lr.catalog.getActiveSources = function() return lr.sources end
        lr.catalog.setActiveSources = function(_, sources)
            lr.switches[#lr.switches + 1] = sources[1] == "ALL" and "ALL" or sources[1].path
            if lr.filter and sources[1] ~= lr.sources[1] then lr.filter = { filtersActive = false, minRating = lr.filter.minRating } end
            lr.sources, lr.switched_at, lr.selected = sources, lr.now, {}
        end
        -- lr.filter: the Library filter, which another source opens without, and so does the way back (issue #467).
        lr.sets = 0
        lr.catalog.getCurrentViewFilter = function() return lr.filter end
        lr.catalog.setViewFilter = function(_, f)
            lr.sets = lr.sets + 1
            if lr.refuses then error("closed", 0) end
            lr.filter = f
        end
        import("LrApplication").activeCatalog = function() return lr.catalog end
        lr.log = helper.log()
        Folders = helper.load('Folders', { Log = lr.log })
        local Photos = { describe = function() return {} end, describePage = function(_, page) return page end, find = function(_, uuid)
            for _, p in ipairs(lr.photos) do if p.uuid == uuid then return p, { uuid = uuid } end end
            return nil, { code = "unknown_photo" }
        end }
        Catalog = helper.load('Catalog', { Log = lr.log, Photos = Photos, Develop = { toDevelop = function() lr.module = "develop" end } })
        DevelopSession = helper.load('DevelopSession')
        Remove = helper.load('Remove')
    end)

    -- A folder of the catalog, on disk unless `missing`.
    local function folder(path, missing)
        lr.catalog_folders[path] = { path = path }
        if not missing then lr.on_disk[path] = "directory" end
    end

    it("Folders.of names each folder once, outside any read gate", function()
        folder("C:/a"); folder("C:/b")
        local found = Folders.of(lr.catalog, { photo(1, "C:/a"), photo(2, "C:/b"), photo(3, "C:/a") })
        assert.are.same({ { path = "C:/a" }, { path = "C:/b" } }, found)
        assert.are.same({}, lr.catalog.insideGate)
    end)

    it("Folders.of refuses a folder missing on disk, one the catalog does not have, and a photo with no path", function()
        folder("C:/a"); folder("E:/gone", true)
        lr.on_disk["C:/unknown"] = "directory"
        for _, p in ipairs({ photo(2, "E:/gone"), photo(2, "C:/unknown"), { localIdentifier = 9 } }) do
            local found, why = Folders.of(lr.catalog, { photo(1, "C:/a"), p })
            assert.is_nil(found)
            assert.are.equal("string", type(why))
        end
    end)

    local function open(p)
        return DevelopSession.withPhoto("spec", lr.catalog, p, function() return { status = "ran", at = lr.now, active = lr.selected[1] } end)
    end

    it("withPhoto stays in the current source when the photo is there", function()
        local r = open(photo(1, "C:/start"))
        assert.are.equal("ran", r.status)
        assert.are.same({}, lr.switches)
    end)

    it("withPhoto takes the photo's own folder after 3 s, never All Photographs, and puts the source back", function()
        folder("C:/a")
        local p = photo(1, "C:/a")
        local r = open(p)
        assert.are.equal(p, r.active)
        assert.is_true(r.at < 4)
        assert.are.same({ "C:/a", "C:/start" }, lr.switches)
        assert.are.equal("library", lr.module)
    end)

    it("withPhoto never opens a folder missing on disk: All Photographs instead", function()
        folder("E:/gone", true)
        assert.are.equal("ran", open(photo(1, "E:/gone")).status)
        assert.are.same({ "ALL", "C:/start" }, lr.switches)
    end)

    it("withPhoto goes on to All Photographs when the folder does not show the photo", function()
        folder("C:/a"); lr.hidden = true
        assert.are.equal("ran", open(photo(1, "C:/a")).status)
        assert.are.same({ "C:/a", "ALL", "C:/start" }, lr.switches)
    end)

    -- Issue #324: Lightroom stops running the plug-in for 7-18 s, and drops a selection made just before or just after.
    -- `lr.stalls[source]`: that long in the first sleep after a switch to `source` ("now": the next sleep).
    describe("when Lightroom stalls", function()
        local mine, other

        before_each(function()
            mine, other = photo(1, "C:/start"), photo(99, "C:/start")
            lr.selected, lr.stalls, lr.drop = { mine }, {}, 0
            import("LrTasks").sleep = function(s)
                lr.now = lr.now + s
                local key = lr.stalls.now and "now" or lr.switches[#lr.switches]
                if key and lr.stalls[key] then
                    lr.now, lr.stalls[key] = lr.now + lr.stalls[key], nil
                    lr.selected, lr.drop = { other }, 1
                end
            end
            local select = lr.catalog.setSelectedPhotos
            lr.catalog.setSelectedPhotos = function(...)
                if lr.drop > 0 then lr.drop = lr.drop - 1; return end
                return select(...)
            end
            folder("C:/a")
        end)

        for _, seconds in ipairs({ 6.7, 14, 18.2 }) do
            it("puts the selection back after a stall of " .. seconds .. " s", function()
                lr.stalls["C:/start"] = seconds
                assert.are.equal("ran", open(photo(2, "C:/a")).status)
                assert.are.same({ mine }, lr.selected)
                assert.are.same({ "C:/a", "C:/start" }, lr.switches)
                assert.are.same({}, lr.log.lines)
            end)
        end

        it("does not switch the source when the photo is in the current one", function()
            lr.drop, lr.stalls.now = 1, 14
            assert.are.equal("ran", open(photo(2, "C:/start")).status)
            assert.are.same({}, lr.switches)
            assert.are.same({ mine }, lr.selected)
        end)

        -- hold_view and release_view: one capture and one put-back around the photos of a batch.
        local function hold(id)
            import("LrTasks").startAsyncTask = function(f) lr.watch = coroutine.create(f) end
            return DevelopSession.holdView({ hold_id = id })
        end
        local function captures()
            local n, was = 0, DevelopSession.captureView
            DevelopSession.captureView = function(...) n = n + 1; return was(...) end
            return function() return n end
        end

        it("a held view is captured once and put back once, for three photos", function()
            local count = captures()
            hold("b1")
            for i = 2, 4 do
                local r = open(photo(i, "C:/a"))
                assert.are.equal("ran", r.status)
                assert.is_nil(r.selection_restored)
            end
            assert.are.same({ "C:/a" }, lr.switches)
            assert.are.equal(1, count())
            assert.are.equal(mine, Catalog.getSelection({}).photos[1]) -- the user's, while Lightroom is on photo 4
            assert.are.same({ selection_restored = true }, DevelopSession.releaseView({ hold_id = "b1" }))
            assert.are.same({ "C:/a", "C:/start" }, lr.switches)
            assert.are.same({ mine }, lr.selected)
            assert.are.equal("library", lr.module)
            local r, err = DevelopSession.releaseView({ hold_id = "b1" })
            assert.is_nil(r)
            assert.are.equal("unknown_hold", err.code)
        end)

        it("turns the user's filter on again after a switch, once for a batch, and says when it could not", function()
            local on = { filtersActive = true, minRating = 5 }
            lr.filter = on
            local r = open(photo(2, "C:/a"))
            assert.is_true(r.filter_restored)
            assert.is_true(r.selection_restored)
            assert.are.same({ on, 1 }, { lr.filter, lr.sets })
            assert.is_nil(open(photo(3, "C:/start")).filter_restored)
            hold("b1")
            for i = 2, 4 do open(photo(i, "C:/a")) end
            assert.are.equal(1, lr.sets)
            assert.are.same({ selection_restored = true, filter_restored = true }, DevelopSession.releaseView({ hold_id = "b1" }))
            assert.are.same({ on, 2 }, { lr.filter, lr.sets })
            lr.refuses = true
            r = open(photo(2, "C:/a"))
            assert.is_false(r.filter_restored)
            assert.is_true(r.selection_restored)
        end)

        it("does not wait for a filter that was off", function()
            lr.filter = { filtersActive = false, minRating = 5 }
            assert.is_nil(open(photo(2, "C:/a")).filter_restored)
            assert.are.equal(0, lr.sets)
        end)

        it("turns it on again after a removal", function()
            lr.filter = { filtersActive = true, minRating = 5 }
            lr.photos = { photo(2, "C:/a") }
            local r = Remove.photos({ photo_uuids = { "U2" }, confirm = true })
            assert.are.equal("removed", r.status)
            assert.is_true(r.filter_restored)
            assert.is_true(lr.filter.filtersActive)
        end)

        it("a held view nothing was moved from is left as the user has it by then", function()
            hold("b1")
            lr.selected = { other }
            assert.are.same({}, DevelopSession.releaseView({ hold_id = "b1" }))
            assert.are.same({ other }, lr.selected)
        end)

        it("a new hold takes over the view of an engine that stopped, unless the user has moved on", function()
            hold("b1")
            open(photo(2, "C:/a"))
            hold("b2")
            assert.are.same({ selection_restored = true }, DevelopSession.releaseView({ hold_id = "b2" }))
            assert.are.same({ mine }, lr.selected)
            hold("b3")
            open(photo(2, "C:/a"))
            lr.selected = { other }
            hold("b4")
            assert.are.same({}, DevelopSession.releaseView({ hold_id = "b4" }))
            assert.are.same({ other }, lr.selected)
        end)

        it("says when the selection did not hold, within its cap, and tries for the same view next time", function()
            local select = lr.catalog.setSelectedPhotos
            lr.catalog.setSelectedPhotos = function(self, p, list) if p ~= mine then select(self, p, list) end end
            hold("b1")
            open(photo(2, "C:/a"))
            lr.selected = { other }
            local t0 = lr.now
            assert.are.same({ selection_restored = false }, DevelopSession.releaseView({ hold_id = "b1" }))
            assert.is_true(lr.now - t0 < 50)
            assert.truthy(lr.log.lines[1]:find("did not hold (wanted photo U1, active photo none)", 1, true))
            lr.catalog.setSelectedPhotos = select
            local count = captures()
            assert.is_true(open(photo(3, "C:/a")).selection_restored)
            assert.are.same({ mine }, lr.selected)
            assert.are.equal(0, count())
        end)

        it("after a failed put-back a photo the user selects is theirs", function()
            local select = lr.catalog.setSelectedPhotos
            lr.catalog.setSelectedPhotos = function(self, p, list) if p ~= mine then select(self, p, list) end end
            assert.is_false(open(photo(2, "C:/a")).selection_restored)
            lr.catalog.setSelectedPhotos, lr.selected = select, { photo(5, "C:/start") }
            assert.is_true(open(photo(3, "C:/a")).selection_restored)
            assert.are.equal(5, lr.selected[1].localIdentifier)
        end)

        it("stalls without end stop at the cap", function()
            import("LrTasks").sleep = function() lr.now = lr.now + 10 end
            lr.selected, lr.catalog.setSelectedPhotos = { other }, function() end
            local t0 = lr.now
            assert.are.equal("skipped", open(photo(2, "C:/a")).status)
            assert.is_true(lr.now - t0 <= 120)
        end)

        it("a view the engine never releases is put back after 120 s idle, not before", function()
            hold("b1")
            local tick = import("LrTasks").sleep
            import("LrTasks").sleep = function(s) if coroutine.running() then coroutine.yield() else tick(s) end end
            open(photo(2, "C:/a"))
            coroutine.resume(lr.watch)
            lr.now = lr.now + 119
            coroutine.resume(lr.watch)
            assert.are.same({ "C:/a" }, lr.switches)
            lr.now = lr.now + 2
            import("LrTasks").sleep = tick
            coroutine.resume(lr.watch)
            assert.are.same({ "C:/a", "C:/start" }, lr.switches)
            assert.are.same({ mine }, lr.selected)
            assert.are.equal("dead", coroutine.status(lr.watch))
        end)
    end)

    it("select_photo stops at the source shown; with in_develop it opens the photo from its own folder and leaves it there", function()
        folder("C:/a"); lr.folder_ready = 2
        local p = photo(1, "C:/a")
        lr.photos = { p }
        local r, err = DevelopSession.selectPhoto({ uuid = "U1" })
        assert.is_nil(r)
        assert.are.equal("select_failed", err.code)
        assert.are.same({}, lr.switches)
        r = DevelopSession.selectPhoto({ uuid = "U1", in_develop = true })
        assert.are.same({ uuid = "U1" }, r)
        assert.are.same({ p }, lr.selected)
        assert.are.same({ "C:/a" }, lr.switches)
        assert.are.equal("develop", lr.module)

        lr.extra, lr.selected = photo(9, "C:/a"), {} -- never the photo alone
        r, err = DevelopSession.selectPhoto({ uuid = "U1", in_develop = true })
        assert.is_nil(r)
        assert.are.equal("select_failed", err.code)
        r, err = DevelopSession.selectPhoto({ uuid = "U7", in_develop = true })
        assert.is_nil(r)
        assert.are.equal("unknown_photo", err.code)
    end)

    local function remove(...)
        lr.photos = { ... }
        local uuids = {}
        for i, p in ipairs(lr.photos) do uuids[i] = p.uuid end
        return Remove.photos({ photo_uuids = uuids, confirm = true })
    end

    it("remove_photos selects through the photos' folders and says so", function()
        folder("C:/a"); folder("C:/b"); lr.folder_ready = 12 -- the retry loop: selections before that are dropped
        local a, b = photo(1, "C:/a"), photo(2, "C:/b")
        local r = remove(a, b)
        assert.are.equal("removed", r.status)
        assert.are.equal("folders", r.source)
        assert.are.same({ "U1", "U2" }, r.removed)
        assert.are.same({ a, b }, lr.removed)
        assert.are.same({ "C:/a", "C:/start" }, lr.switches)
    end)

    it("remove_photos falls back to All Photographs, with the rest of its 60 s, and says so", function()
        folder("E:/gone", true); lr.all_ready = 22
        local r = remove(photo(1, "E:/gone"))
        assert.are.equal("removed", r.status)
        assert.are.equal("all_photographs", r.source)
        assert.are.same({ "ALL", "C:/start" }, lr.switches)

        lr.removed, lr.switches, lr.hidden = nil, {}, true
        folder("C:/a")
        r = remove(photo(2, "C:/a"))
        assert.are.equal("removed", r.status)
        assert.are.equal("all_photographs", r.source)
        assert.are.same({ "C:/a", "ALL", "C:/start" }, lr.switches)
    end)

    it("remove_photos removes nothing while the selection is not exactly the photos, within 70 s", function()
        folder("C:/a"); lr.extra = photo(9, "C:/a")
        local r = remove(photo(1, "C:/a"), photo(2, "C:/a"))
        assert.are.equal("failed", r.status) -- as many selected as named, but not the ones named
        assert.are.same({ "U1", "U2" }, r.not_removed)
        assert.is_nil(lr.removed)
        assert.is_true(lr.now <= 70)
    end)

    it("remove_photos refuses a master whose copy is not named, before Lightroom moves", function()
        folder("C:/a")
        local p = photo(1, "C:/a")
        p.copies = { photo(5, "C:/a") }
        local r, err = remove(p)
        assert.is_nil(r)
        assert.are.equal("copies_not_included", err.code)
        assert.are.same({}, lr.switches)
        assert.is_nil(lr.removed)
    end)
end)
