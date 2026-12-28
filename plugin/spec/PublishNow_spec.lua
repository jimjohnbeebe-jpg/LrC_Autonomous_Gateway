-- PublishNow.lua (GitHub issue #377) against stand-ins: off unless the user turned it on, one publish of a collection at a
-- time, and what is known of GPS positions, never a setting's value or a provider's words.
local helper = require 'spec_helper'

local SECRET = "token=abc123"

describe("PublishNow", function()
    local PublishNow, prefs, now, tasks, collection, settings, done, published

    before_each(function()
        _G.LrCAVG_PublishRuns = nil
        prefs, now, tasks, done, published = "ask", 100, {}, nil, 0
        settings = { LR_removeLocationMetadata = false, password = SECRET }
        import("LrDate").currentTime = function() return now end
        import("LrPrefs").prefsForPlugin = function() return {} end
        import("LrTasks").startAsyncTask = function(fn) tasks[#tasks + 1] = fn end
        import("LrApplication").activeCatalog = function() return {} end
        local service = {
            getName = function() return "Client site" end, getPluginId = function() return "com.example" end,
            getPublishSettings = function() return settings end,
        }
        local function member(status, gps)
            return { status = status, getPhoto = function() return { getRawMetadata = function() return gps end } end }
        end
        collection = {
            getName = function() return "Wedding" end,
            getPublishedPhotos = function() return { member("waits", { latitude = 1, longitude = 2 }), member("waits"), member("sent", { latitude = 1, longitude = 2 }) } end,
            publishNow = function(_, callback) published, done = published + 1, callback end,
        }
        PublishNow = helper.load('PublishNow', {
            Prefs = { read = function() return { publishing = prefs } end },
            Photos = { position = function(gps) return gps end },
            Publish = {
                find = function(_, _, id) if id == 21 then return collection, service end return nil, { code = "unknown_collection" } end,
                read = function(expected, fn) local ok, v = pcall(fn) if ok and type(v) == expected then return v end end,
                waits = function(m) return m.status == "waits" end,
            },
        })
    end)

    local ids = { service_id = 7, collection_id = 21 }

    it("starts nothing while publishing is off", function()
        prefs = "off"
        local r, err = PublishNow.start(ids)
        assert.is_nil(r)
        assert.are.equal("publishing_off", err.code)
        assert.are.equal(0, #tasks)
        assert.is_false(PublishNow.info(ids).allowed)
    end)

    it("publishes in a task of its own, tells how it goes, and starts no second one meanwhile", function()
        assert.is_nil(PublishNow.info(ids).run)
        assert.are.same({ status = "started" }, PublishNow.start(ids))
        assert.are.equal(0, published)
        tasks[1]()
        assert.are.equal(1, published)
        now = 103
        assert.are.same({ state = "running", seconds = 3 }, PublishNow.info(ids).run)
        local r, err = PublishNow.start(ids)
        assert.is_nil(r)
        assert.are.equal("publish_running", err.code)
        done()
        now = 200
        assert.are.same({ state = "finished", seconds = 3 }, PublishNow.info(ids).run)
        assert.are.same({ status = "started" }, PublishNow.start(ids))
    end)

    it("does not wait for ever for a publish that never said it was done", function()
        PublishNow.start(ids)
        now = now + PublishNow.STALE_SECONDS
        assert.is_nil(PublishNow.info(ids).run)
        assert.are.same({ status = "started" }, PublishNow.start(ids))
    end)

    it("says that it failed, not the provider's words", function()
        collection.publishNow = function() error("provider said " .. SECRET) end
        PublishNow.start(ids)
        tasks[1]()
        assert.are.same({ state = "failed", seconds = 0 }, PublishNow.info(ids).run)
    end)

    it("counts the waiting photos with a position, only when asked, and gives no other setting", function()
        assert.is_nil(PublishNow.info(ids).with_location)
        local i = PublishNow.info({ service_id = 7, collection_id = 21, location = true })
        assert.are.same({ allowed = true, service = "Client site", collection = "Wedding", plugin_id = "com.example", location_removed = false, with_location = 1, location_unread = 0 }, i)
    end)

    it("counts a position it could not read apart, and gives no count when the photos could not be read", function()
        local function waiting(read) return { status = "waits", getPhoto = function() return { getRawMetadata = read } end } end
        collection.getPublishedPhotos = function() return { waiting(function() error("no") end), waiting(function() return nil end) } end
        local i = PublishNow.info({ service_id = 7, collection_id = 21, location = true })
        assert.are.equal(0, i.with_location)
        assert.are.equal(1, i.location_unread)
        collection.getPublishedPhotos = function() error("no") end
        i = PublishNow.info({ service_id = 7, collection_id = 21, location = true })
        assert.is_nil(i.with_location)
        assert.is_nil(i.location_unread)
    end)

    it("knows that a position is removed only from a setting that says so", function()
        local function removed(s) settings = s return PublishNow.info({ service_id = 7, collection_id = 21, location = true }).location_removed end
        assert.is_true(removed({ LR_removeLocationMetadata = true }))
        assert.is_true(removed({ removeLocationMetadata = true }))
        assert.is_true(removed({ LR_embeddedMetadataOption = "copyrightOnly" }))
        assert.is_nil(removed({}))
        assert.is_nil(removed(nil))
    end)

    it("refuses a collection that is not there", function()
        local _, err = PublishNow.start({ service_id = 7, collection_id = 1 })
        assert.are.equal("unknown_collection", err.code)
        local r = PublishNow.info({ service_id = 7, collection_id = 1 })
        assert.is_nil(r)
    end)
end)
