-- CollectionTree (issue #309 group 1): what is written, what is refused and what the read-back says, over a small
-- made-up catalog tree. The stand-in Gate runs its function at once and rolls nothing back when it raises.
local helper = require 'spec_helper'

describe("CollectionTree", function()
    local Tree, Edit, catalog, byId, gate
    local STUBS = { "Gate", "KeywordTree", "Metadata", "Photos", "Transfer", "CollectionEdit" }

    local function container(self)
        self.collections, self.sets = {}, {}
        self.getChildCollections = function() return { unpack(self.collections) } end
        self.getChildCollectionSets = function() return { unpack(self.sets) } end
        self.getChildren = function()
            local all = { unpack(self.collections) }
            for _, s in ipairs(self.sets) do all[#all + 1] = s end
            if self.saved then all[#all + 1] = self.saved end
            return all
        end
        return self
    end

    local function without(list, item)
        for i = #list, 1, -1 do if list[i] == item then table.remove(list, i) end end
    end

    -- A node under `parent` (nil: the catalog); `list` is "sets" or "collections".
    local function node(name, parent, list, kind)
        local n = { name = name, parent = parent }
        n.getName = function() return n.name end
        n.getParent = function() return n.parent end
        n.type = function() return kind end
        n.delete = function()
            if n.sticks then return end
            if n.raises then error("cannot delete " .. n.name, 0) end
            without((n.parent or catalog)[list], n)
            if n.localIdentifier then byId[n.localIdentifier] = nil end
        end
        table.insert((parent or catalog)[list], n)
        return n
    end

    local function newSet(name, parent, kind) return container(node(name, parent, "sets", kind or "LrCollectionSet")) end

    local function newCollection(id, name, parent, opts)
        opts = opts or {}
        local c = node(name, parent, "collections", opts.kind or "LrCollection")
        c.localIdentifier, c.rules, byId[id] = id, opts.rules, c
        c.photos = {}
        for i = 1, opts.photos or 0 do c.photos[i] = { uuid = name .. i, localIdentifier = id * 100 + i } end
        c.isSmartCollection = function() return c.rules ~= nil end
        c.getSearchDescription = function() return c.rules end
        c.getPhotos = function() return c.photos end
        c.setSearchDescription = function(_, d) c.rules = d end
        c.setName = function(_, v) if c.refuses then return false end; c.name = v; return true end
        c.setParent = function(_, p)
            without((c.parent or catalog).collections, c)
            c.parent = p
            table.insert((p or catalog).collections, c)
        end
        return c
    end

    before_each(function()
        byId, gate = {}, { calls = 0 }
        catalog = container(helper.catalog({
            getCollectionByLocalIdentifier = function(_, id) return byId[id] end,
            batchGetRawMetadata = function(_, photos)
                local out = {}
                for _, p in ipairs(photos) do out[p] = { uuid = p.uuid } end
                return out
            end,
        }))
        helper.sdk.LrApplication = { activeCatalog = function() return catalog end }
        for _, m in ipairs(STUBS) do package.loaded[m] = nil end
        helper.load('Transfer', {
            Gate = { write = function(_, _, fn)
                gate.calls = gate.calls + 1
                if gate.first then gate.first() end
                if gate.busy then return nil, { code = "gate_busy" } end
                fn()
                return "executed"
            end },
            Metadata = {}, Photos = {},
        })
        Edit = helper.load('CollectionEdit')
        Tree = helper.load('CollectionTree')
    end)

    after_each(function()
        for _, m in ipairs(STUBS) do package.loaded[m] = nil end
    end)

    local function code(r, err)
        assert.is_nil(r)
        return err.code
    end

    describe("edit", function()
        it("renames in place, and moves into a set named by its path, case and spaces aside", function()
            local y2026 = newSet("2026", newSet("Best", nil))
            local birds = newCollection(1, "Birds", nil)
            local r = Tree.edit({ collection_id = 1, new_name = "Owls", parent_path = "best/2026" })
            assert.are.same({ "Birds", "Owls", "Best / 2026" }, { r.before.name, r.after.name, r.after.set_path })
            assert.is_nil(r.write_error)
            assert.are.equal(y2026, birds.parent)
            assert.are.same({}, catalog.insideGate)
            assert.is_nil(Tree.edit({ collection_id = 1, parent_path = "" }).after.set_path)
        end)

        it("refuses a name a sibling collection or set holds, case aside, but not its own", function()
            newCollection(1, "Birds", nil)
            newCollection(2, "Owls", nil)
            newSet("Trips", nil)
            assert.are.equal("already_exists", code(Tree.edit({ collection_id = 1, new_name = "owls" })))
            assert.are.equal("already_exists", code(Tree.edit({ collection_id = 1, new_name = "TRIPS" })))
            assert.are.equal("birds", Tree.edit({ collection_id = 1, new_name = "birds" }).after.name)
        end)

        it("moves first when the old place already holds the new name", function()
            local trips = newSet("Trips", nil)
            local birds = newCollection(1, "Birds", nil)
            newCollection(2, "Owls", nil)
            local real, order = birds.setName, nil
            birds.setName = function(c, v) order = birds.parent; return real(c, v) end
            assert.are.equal("Owls", Tree.edit({ collection_id = 1, new_name = "Owls", parent_path = "Trips" }).after.name)
            assert.are.equal(trips, order)
        end)

        it("refuses an unknown set and a path two sets read as, and writes nothing", function()
            local birds = newCollection(1, "Birds", nil)
            assert.are.equal("unknown_set", code(Tree.edit({ collection_id = 1, parent_path = "Nope" })))
            newSet("B", newSet("A", nil))
            newSet("A / B", nil)
            assert.are.equal("ambiguous_set", code(Tree.edit({ collection_id = 1, new_name = "X", parent_path = "A / B" })))
            assert.are.equal("Birds", birds.name)
        end)

        it("replaces the rules, and reads back what Lightroom holds", function()
            local rule = { criteria = "rating", operation = "==", value = 4 }
            newCollection(1, "Best", nil, { rules = { combine = "intersect", { criteria = "rating", operation = "==", value = 5 } } })
            local held = Edit.rules(byId[1])
            assert.are.equal("collection_changed", code(Tree.edit({ collection_id = 1, criteria = { rule }, expect_rules = { combine = "union" } })))
            assert.are.equal(0, gate.calls)
            local r = Tree.edit({ collection_id = 1, criteria = { rule }, expect_rules = held })
            assert.are.equal(5, r.before.search_description["1"].value)
            assert.are.same({ combine = "intersect", ["1"] = rule }, r.after.search_description)
        end)

        it("writes nothing when the collection changed before the gate opened", function()
            local function rules(combine) return { combine = combine, { criteria = "rating", operation = "==", value = 5 } } end
            local best = newCollection(1, "Best", nil, { rules = rules("intersect") })
            local criteria = { { criteria = "rating", operation = "==", value = 4 } }
            gate.first = function() best.rules = rules("union") end
            local r, err = Tree.edit({ collection_id = 1, criteria = criteria, new_name = "Four", expect_rules = Edit.rules(best) })
            assert.are.equal("collection_changed", code(r, err))
            assert.is_true(err.recoverable)
            assert.are.same({ "Best", rules("union") }, { best.name, best.rules })
            gate.first = function() best.name = "Hawks" end
            assert.are.equal("collection_changed", code(Tree.edit({ collection_id = 1, new_name = "Owls" })))
            assert.are.equal("Hawks", best.name)
        end)

        it("gives a refused name as write_error with the read-back, and a busy gate as its error", function()
            local birds = newCollection(1, "Birds", nil)
            birds.refuses = true
            local r = Tree.edit({ collection_id = 1, new_name = "Owls" })
            assert.truthy(r.write_error:find("refused the name", 1, true))
            assert.are.equal("Birds", r.after.name)
            gate.busy = true
            assert.are.equal("gate_busy", code(Tree.edit({ collection_id = 1, new_name = "Owls" })))
        end)

        it("refuses a call with nothing to change, a name with a slash and a published collection", function()
            newCollection(1, "Birds", nil)
            newCollection(2, "Site", nil, { kind = "LrPublishedCollection" })
            assert.are.equal("bad_request", code(Tree.edit({ collection_id = 1 })))
            assert.are.equal("bad_request", code(Tree.edit({ collection_id = 1, new_name = "a/b" })))
            assert.are.equal("unknown_collection", code(Tree.edit({ collection_id = 2, new_name = "x" })))
        end)
    end)

    describe("deleteSet", function()
        local trips, inner, rome

        before_each(function()
            trips = newSet("Trips", nil)
            inner = newSet("2026", trips)
            rome = newCollection(1, "Rome", inner, { photos = 2 })
            newCollection(2, "Best", trips, { rules = { combine = "intersect", { criteria = "rating", operation = "==", value = 5 } } })
            newCollection(3, "Birds", nil)
        end)

        it("refuses a set that is not empty, with the counts", function()
            local r, err = Tree.deleteSet({ path = "Trips" })
            assert.are.equal("set_not_empty", code(r, err))
            assert.truthy(err.message:find("2 collections and 1 collection sets", 1, true))
            assert.are.equal(0, gate.calls)
        end)

        it("deletes the contents and the set, and gives what makes them again", function()
            local r = Tree.deleteSet({ path = "trips", delete_contents = true })
            assert.are.same({ "Trips", "Trips / 2026" }, r.sets)
            assert.are.same({ collections = {}, sets = {} }, r.remaining)
            assert.are.equal(2, #r.collections)
            for _, c in ipairs(r.collections) do
                if c.name == "Rome" then assert.are.same({ "Rome1", "Rome2" }, c.member_uuids) else assert.are.equal(5, c.search_description["1"].value) end
            end
            assert.are.same({}, catalog.sets)
            assert.are.equal(1, #catalog.collections)
            assert.are.same({}, catalog.insideGate)
        end)

        it("asks for delete_contents for a set that looks empty too: saved collections are in no list", function()
            newSet("Empty", nil)
            local r, err = Tree.deleteSet({ path = "Empty" })
            assert.are.equal("set_not_empty", code(r, err))
            assert.truthy(err.message:find("Saved web", 1, true))
            assert.are.equal(0, gate.calls)
            assert.are.same({ collections = {}, sets = {} }, Tree.deleteSet({ path = "Empty", delete_contents = true }).remaining)
        end)

        it("refuses a set, also an inner one, with a child in neither list, also one that came before the gate", function()
            inner.saved = {}
            assert.are.equal("unseen_collections", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            assert.are.equal(0, gate.calls)
            inner.saved = nil
            gate.first = function() trips.saved = {} end
            assert.are.equal("set_changed", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            assert.are.equal(rome, byId[1])
        end)

        it("deletes nothing when the contents changed before the gate, or cannot all be listed", function()
            gate.first = function() newCollection(4, "New", inner) end
            assert.are.equal("set_changed", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            assert.are.equal(rome, byId[1])
            Edit.MAX_MEMBERS, gate.calls = 1, 0
            assert.are.equal("too_large", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            assert.are.equal(0, gate.calls)
        end)

        it("deletes nothing when a photo or a rule changed before the gate opened", function()
            gate.first = function() rome.photos[2] = { uuid = "late", localIdentifier = 999 } end
            assert.are.equal("set_changed", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            gate.first = function() byId[2].rules = { combine = "union", { criteria = "rating", operation = "==", value = 5 } } end
            assert.are.equal("set_changed", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            assert.are.equal(rome, inner.collections[1])
        end)

        it("does not take a set elsewhere that reads as an inner one for what is left", function()
            newSet("Trips / 2026", nil)
            local r = Tree.deleteSet({ path = "Trips", delete_contents = true })
            assert.are.same({ collections = {}, sets = {} }, r.remaining)
            assert.are.equal(1, #catalog.sets)
        end)

        it("names the sets that making the collections again does not make again", function()
            assert.are.same({}, Tree.deleteSet({ path = "Trips", delete_contents = true }).by_hand)
            local art = newSet("Art", nil)
            newSet("Empty", art)
            newCollection(6, "Oslo", newSet("Norway/Oslo", art))
            assert.are.same({ "Art / Empty", "Art / Norway/Oslo" }, Tree.deleteSet({ path = "Art", delete_contents = true }).by_hand)
        end)

        it("counts the members of all its collections against one limit", function()
            newCollection(5, "Oslo", trips, { photos = 2 })
            Edit.MAX_MEMBERS = 3
            assert.are.equal("too_large", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
        end)

        it("names what is left when Lightroom keeps some of it, and what it raised", function()
            rome.sticks, trips.raises = true, true
            local r = Tree.deleteSet({ path = "Trips", delete_contents = true })
            assert.are.same({ collections = { 1 }, sets = { "Trips" } }, r.remaining)
            assert.truthy(r.write_error:find("cannot delete Trips", 1, true))
        end)

        it("refuses a set that holds a published one", function()
            newSet("Site", trips, "LrPublishedCollectionSet")
            assert.are.equal("published_collection", code(Tree.deleteSet({ path = "Trips", delete_contents = true })))
            assert.are.equal(0, gate.calls)
        end)
    end)
end)
