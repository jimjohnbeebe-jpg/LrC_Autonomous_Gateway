-- Issue #309: get_publish_status (Publish.lua) against stand-ins for the publish services.
local helper = require 'spec_helper'

local SECRET = "token=abc123"

-- An object whose methods answer the given values; a function value is called instead (to raise).
local function sdk(id, answers)
    local o = { localIdentifier = id }
    for method, value in pairs(answers) do
        o[method] = function() if type(value) == "function" then return value() end return value end
    end
    return o
end
local function raises() error("provider said " .. SECRET) end

describe("Publish.status", function()
    local Publish, services, collections, described, members, photos

    before_each(function()
        described = nil
        import("LrApplication").activeCatalog = function()
            return {
                getPublishServices = function() return type(services) == "function" and services() or services end,
                getPublishedCollectionByLocalIdentifier = function(_, id) return collections[id] end,
            }
        end
        Publish = helper.load('Publish', { Photos = { describePage = function(_, photos)
            described = photos
            local out = {}
            for i, p in ipairs(photos) do out[i] = { uuid = p.uuid, filename = p.filename } end
            return out
        end } })
        local site = sdk(7, { getName = "Client site" })
        members, photos = {}, {}
        local function member(uuid, answers)
            local photo = { uuid = uuid, filename = uuid .. ".NEF", localIdentifier = #members + 100 }
            photos[#photos + 1] = photo
            answers.getPhoto = answers.getPhoto or photo
            members[#members + 1] = sdk(nil, answers)
        end
        member("A", { getPublishCount = 0, getEditedFlag = raises })
        member("B", { getPublishCount = 2, getEditedFlag = true })
        member("C", { getPublishCount = 1, getEditedFlag = false })
        member("D", { getPublishCount = 1, getEditedFlag = raises })
        member("E", { getPublishCount = raises, getEditedFlag = false })
        local inSet = sdk(22, { getName = "Album" })
        collections = {
            [21] = sdk(21, { getName = "Wedding", getService = site, getPhotos = photos, getPublishedPhotos = members }),
            [30] = sdk(30, { getName = "A set", getService = site, getPhotos = {}, getPublishedPhotos = raises }),
            [40] = sdk(40, { getService = raises }),
        }
        site.getChildCollections = function() return { collections[21], sdk(23, { getName = raises }) } end
        site.getChildCollectionSets = function()
            return { sdk(24, { getName = "2026", getChildCollections = { inSet }, getChildCollectionSets = {} }),
                sdk(25, { getName = "Broken", getChildCollections = raises, getChildCollectionSets = {} }) }
        end
        services = { site, sdk(8, { getName = raises, getChildCollections = raises, getChildCollectionSets = raises }) }
    end)

    it("lists the services, and marks one it could not read", function()
        assert.are.same({ count = 2, services = { { service_id = 7, name = "Client site" }, { service_id = 8, unavailable = true } } }, Publish.status({}))
    end)

    it("lists a service's collections with those in sets, and marks what it could not read", function()
        assert.are.same({ count = 4, collections = {
            { collection_id = 21, path = "Wedding" }, { collection_id = 23, unavailable = true },
            { collection_id = 22, path = "2026 / Album" }, { path = "Broken", unavailable = true },
        } }, Publish.status({ service_id = 7 }))
        assert.are.same({ { collection_id = 23, unavailable = true } }, Publish.status({ service_id = 7, offset = 1, limit = 1 }).collections)
    end)

    it("gives each photo's status from the count and the edited flag, never a guess", function()
        local r = Publish.status({ service_id = 7, collection_id = 21 })
        assert.are.equal(5, r.count)
        assert.are.same({ uuid = "A", filename = "A.NEF", status = "never_published", publish_count = 0 }, r.photos[1])
        assert.are.same({ uuid = "B", filename = "B.NEF", status = "edited", publish_count = 2 }, r.photos[2])
        assert.are.same({ uuid = "C", filename = "C.NEF", status = "unchanged", publish_count = 1 }, r.photos[3])
        assert.are.same({ uuid = "D", filename = "D.NEF", status = "unavailable", publish_count = 1 }, r.photos[4])
        assert.are.same({ uuid = "E", filename = "E.NEF", status = "unavailable" }, r.photos[5])
    end)

    it("counts a photo without publication data as never published (Jim's run of 2026-12-28)", function()
        photos[6] = { uuid = "F", filename = "F.NEF", localIdentifier = 200 }
        local row = { uuid = "F", filename = "F.NEF", status = "never_published", publish_count = 0 }
        assert.are.same(row, Publish.status({ service_id = 7, collection_id = 21 }).photos[6])
        for i = #members, 1, -1 do members[i] = nil end
        local r = Publish.status({ service_id = 7, collection_id = 21 })
        assert.are.equal(6, r.count)
        for _, p in ipairs(r.photos) do assert.are.equal("never_published", p.status) end
    end)

    it("does not guess when publication data names no photo: a photo without data may be that one", function()
        members[3].getPhoto = raises
        local r = Publish.status({ service_id = 7, collection_id = 21 })
        assert.are.equal(5, r.count)
        assert.are.same({ uuid = "C", filename = "C.NEF", status = "unavailable" }, r.photos[3])
        assert.are.equal("edited", r.photos[2].status)
    end)

    it("keeps publication data that names no photo as a row, when every photo in the collection has its own (Greptile, PR #470)", function()
        members[3].getPhoto = raises
        table.remove(photos, 3)
        local r = Publish.status({ service_id = 7, collection_id = 21 })
        assert.are.equal(5, r.count)
        assert.are.equal("D.NEF", r.photos[3].filename)
        assert.are.same({ status = "unavailable" }, r.photos[5])
        assert.are.same({ { status = "unavailable" } }, Publish.status({ service_id = 7, collection_id = 21, offset = 4 }).photos)
    end)

    it("lists a photo published and since taken out of the collection, last", function()
        table.remove(photos, 2)
        local r = Publish.status({ service_id = 7, collection_id = 21 })
        assert.are.equal(5, r.count)
        assert.are.same({ uuid = "B", filename = "B.NEF", status = "removed", publish_count = 2 }, r.photos[5])
    end)

    it("reads only the page's photos", function()
        local r = Publish.status({ service_id = 7, collection_id = 21, offset = 1, limit = 2 })
        assert.are.equal(5, r.count)
        assert.are.equal(2, #r.photos)
        assert.are.equal(2, #described)
        assert.are.equal("B", r.photos[1].uuid)
        assert.are.same({}, Publish.status({ service_id = 7, collection_id = 21, offset = 6 }).photos)
    end)

    it("refuses with its own words, never the provider's", function()
        local function refused(code, payload)
            local r, err = Publish.status(payload)
            assert.is_nil(r)
            assert.are.equal(code, err.code)
            assert.is_nil(err.message:find(SECRET, 1, true))
        end
        refused("unknown_service", { service_id = 99 })
        refused("read_failed", { service_id = 8 })
        refused("unknown_collection", { service_id = 7, collection_id = 99 })
        refused("unknown_collection", { service_id = 8, collection_id = 21 })
        refused("read_failed", { service_id = 7, collection_id = 30 })
        refused("read_failed", { service_id = 7, collection_id = 40 })
        refused("bad_request", { collection_id = 21 })
        refused("bad_request", { service_id = 1.5 })
        refused("bad_request", { limit = 201 })
        refused("bad_request", { offset = -1 })
        services = raises
        refused("read_failed", {})
    end)
end)
