-- Catalog.copyOnce: a copy asked for right after the photo was selected, with nothing selected before, fails inside
-- Lightroom and is tried again; any other failure is not.
local helper = require 'spec_helper'

describe("Catalog.copyOnce", function()
    local Catalog, lr, catalog, photo

    before_each(function()
        lr = { slept = 0, calls = 0 }
        photo = { localIdentifier = 1 }
        import("LrDate").currentTime = function() return lr.slept end
        import("LrTasks").sleep = function(s) lr.slept = lr.slept + s end
        catalog = {
            setSelectedPhotos = function() end,
            getTargetPhoto = function() return photo end,
            getTargetPhotos = function() return { photo } end,
            createVirtualCopies = function(_, name)
                lr.calls = lr.calls + 1
                if lr.slept < lr.ready then error(lr.message, 0) end
                return { { localIdentifier = 2, name = name } }
            end,
        }
        local describePhoto = function(_, p) return { uuid = "C" .. p.localIdentifier, is_virtual_copy = true, master_local_id = 1, copy_name = p.name } end
        Catalog = helper.load('Catalog', { Develop = {}, Log = helper.log(), Photos = { describe = describePhoto }, Locks = { release = function() end } })
    end)

    local function copy() return Catalog.copyOnce(catalog, photo, { local_id = 1 }, "AVG A", function() return true end) end

    it("tries again once Lightroom has had time to take the selection", function()
        lr.ready, lr.message = 2, "?:0: attempt to index a boolean value"
        local made, why = copy()
        assert.is_nil(why)
        assert.are.equal("C2", made.uuid)
        assert.are.equal(3, lr.calls)
    end)

    it("makes no copy when the lock is lost while the photo is selected again", function()
        lr.ready, lr.message = 1, "?:0: attempt to index a boolean value"
        local lost = false
        catalog.setSelectedPhotos = function() if lr.slept > 0 then lost = true end end
        local _, why = Catalog.copyOnce(catalog, photo, { local_id = 1 }, "AVG A", function() return not lost end)
        assert.are.equal("lock_lost", why.code)
        assert.are.equal(1, lr.calls)
    end)

    it("gives Lightroom's reason when it stays so, and does not repeat another failure", function()
        lr.ready, lr.message = 99, "?:0: attempt to index a boolean value"
        local _, why = copy()
        assert.are.equal("copy_failed", why.code)
        assert.are.equal(3, lr.calls)
        lr.calls, lr.message = 0, "no space"
        _, why = copy()
        assert.is_truthy(why.message:find("no space", 1, true))
        assert.are.equal(1, lr.calls)
    end)
end)
