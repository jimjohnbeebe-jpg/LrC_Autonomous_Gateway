-- Snapshots.delete and DevelopSession.restoreView, both found on LrC 16.1 (PR #310): a snapshot deleted by whichever id
-- Lightroom takes, and a selection made again until it holds after a source switch. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("Snapshots.delete", function()
    local Snapshots, lr, DevelopSession

    before_each(function()
        lr = { now = 0, inDevelop = false, tried = {}, snaps = { { snapshotID = "S1", name = "AVG a", id_global = "G1" } } }
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        local photo = {
            getDevelopSnapshots = function() return lr.snaps end,
            deleteDevelopSnapshot = function(_, key)
                lr.tried[#lr.tried + 1] = key
                if lr.takes(key) then lr.snaps = {} end
            end,
        }
        import("LrApplication").activeCatalog = function() return { withReadAccessDo = function(_, f) f() end } end
        DevelopSession = helper.load('DevelopSession', { Log = helper.log(), Develop = {}, Catalog = {}, Folders = {} })
        DevelopSession.withPhoto = function(_, _, _, fn) lr.inDevelop = true; return fn() end
        Snapshots = helper.load('Snapshots', {
            Photos = { find = function() return photo, { uuid = "U1" } end },
            Gate = { write = function(_, _, f) f(); return "executed" end },
        })
    end)

    local function delete() return Snapshots.delete({ photo_uuid = "U1", snapshot_id = "S1" }) end

    it("deletes by id_global with the photo in Develop, in one try and without waiting", function()
        lr.takes = function(key) return key == "G1" and lr.inDevelop end
        assert.are.equal("S1", delete().snapshot_id)
        assert.are.same({ "G1" }, lr.tried)
        assert.are.equal(0, lr.now)
    end)

    it("falls back to snapshotID, also when Lightroom did not open the photo in Develop", function()
        lr.takes = function(key) return key == "S1" end
        assert.are.equal("S1", delete().snapshot_id)
        assert.are.same({ "G1", "S1" }, lr.tried)
        lr.snaps, lr.tried = { { snapshotID = "S1", name = "AVG a", id_global = "G1" } }, {}
        DevelopSession.withPhoto = function() return { status = "skipped", reason = "not selected" } end
        assert.are.equal("S1", delete().snapshot_id)
        assert.are.same({ "S1" }, lr.tried)
    end)

    it("goes straight to snapshotID for a snapshot with no id_global", function()
        lr.snaps = { { snapshotID = "S1", name = "AVG a" } }
        lr.takes = function(key) return key == "S1" end
        assert.are.equal("S1", delete().snapshot_id)
        assert.are.same({ "S1" }, lr.tried)
        assert.is_false(lr.inDevelop)
    end)

    it("answers the lock's or the gate's busy error and tries nothing more", function()
        lr.takes = function() return false end
        DevelopSession.withPhoto = function() return nil, { code = "lightroom_busy" } end
        local r, err = delete()
        assert.is_nil(r)
        assert.are.equal("lightroom_busy", err.code)
        assert.are.same({}, lr.tried)
    end)

    it("answers delete_failed when no way works", function()
        lr.takes = function() return false end
        local r, err = delete()
        assert.is_nil(r)
        assert.are.equal("delete_failed", err.code)
    end)

    it("restoreView selects again until the selection holds after a source switch", function()
        local mine, other, asked = { localIdentifier = 1 }, { localIdentifier = 2 }, 0
        local active = other
        import("LrApplicationView").getCurrentModuleName = function() return "library" end
        local catalog = {
            setActiveSources = function() end,
            setSelectedPhotos = function(_, p) asked = asked + 1; if asked >= 3 then active = p end end,
            getTargetPhoto = function() return active end,
            getTargetPhotos = function() return { active } end,
        }
        local view = { module = "library", sources = {}, active = mine, selection = { mine } }
        DevelopSession.restoreView(catalog, view, true)
        assert.are.equal(mine, active)
        assert.are.equal(3, asked)
        DevelopSession.restoreView(catalog, view, false)
        assert.are.equal(4, asked)
    end)
end)
