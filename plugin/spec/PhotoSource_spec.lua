-- Folders.of and its two callers: DevelopSession.withPhoto (a photo outside the current source) and Remove.photos
-- (issue #286). Lightroom is a fake with a clock that only sleep moves: a photo can be selected only while a source
-- that holds it is active, and `lr.all_ready` / `lr.folder_ready` say from when on such a source takes a selection.
local helper = require 'spec_helper'

describe("a photo's own folder as the source", function()
    local lr, DevelopSession, Folders, Remove

    local function photo(id, folder)
        return { localIdentifier = id, uuid = "U" .. id, path = folder .. "/" .. id .. ".NEF", folder = folder }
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
            lr.sources, lr.switched_at, lr.selected = sources, lr.now, {}
        end
        import("LrApplication").activeCatalog = function() return lr.catalog end
        lr.log = helper.log()
        Folders = helper.load('Folders', { Log = lr.log })
        local Photos = { describe = function() return {} end, find = function(_, uuid)
            for _, p in ipairs(lr.photos) do if p.uuid == uuid then return p, { uuid = uuid } end end
            return nil, { code = "unknown_photo" }
        end }
        helper.load('Catalog', { Log = lr.log, Photos = Photos, Develop = { toDevelop = function() lr.module = "develop" end } })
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
