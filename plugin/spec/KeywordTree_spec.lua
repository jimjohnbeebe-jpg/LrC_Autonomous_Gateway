-- KeywordTree.lua's pure helpers: keyword paths split, joined, folded and diffed (issue #213).
local helper = require 'spec_helper'
local log = helper.log()
local KeywordTree = helper.load('KeywordTree', { Log = log })

describe("KeywordTree.split and join", function()
    it("splits on | and trims each level", function()
        assert.are.same({ "A", "B", "C" }, KeywordTree.split("A | B|C"))
        assert.are.equal("A|B", KeywordTree.join({ "A", "B" }))
    end)

    it("refuses an empty level and a non-string", function()
        for _, bad in ipairs({ "A||B", "|A", "A|", "", " " }) do
            local parts, why = KeywordTree.split(bad)
            assert.is_nil(parts)
            assert.truthy(why:find("empty level", 1, true))
        end
        local parts, why = KeywordTree.split(5)
        assert.is_nil(parts)
        assert.are.equal("a keyword must be a string", why)
    end)
end)

describe("KeywordTree.fold", function()
    it("lowers ASCII with string.lower and hands any other name to LrStringUtils.lower", function()
        assert.are.equal("abc", KeywordTree.fold("AbC"))
        local seen
        local before = helper.sdk.LrStringUtils.lower
        helper.sdk.LrStringUtils.lower = function(s) seen = s; return "folded" end
        assert.are.equal("folded", KeywordTree.fold("\195\137t\195\169"))
        helper.sdk.LrStringUtils.lower = before
        assert.are.equal("\195\137t\195\169", seen)
    end)
end)

describe("KeywordTree.parseList", function()
    it("splits each keyword, takes nil as none, and refuses a non-list or a bad keyword", function()
        assert.are.same({}, KeywordTree.parseList(nil))
        assert.are.same({ { "A", "B" }, { "C" } }, KeywordTree.parseList({ "A|B", "C" }))
        assert.is_nil(KeywordTree.parseList("A"))
        assert.is_nil(KeywordTree.parseList({ "A||B" }))
    end)
end)

describe("KeywordTree.changes", function()
    it("adds what the photo lacks once and removes by path, case aside", function()
        local toAdd, removeAt = KeywordTree.changes({ "Places|Paris", "Travel" },
            { { "places", "paris" }, { "New" }, { "new" } }, { { "TRAVEL" } })
        assert.are.same({ { "New" } }, toAdd)
        assert.are.same({ 2 }, removeAt)
    end)

    it("takes a one-level name as the top-level keyword only", function()
        local more, all = KeywordTree.changes({ "Places|Paris", "Paris", "Old" }, { { "paris" }, { "New" } }, nil)
        assert.are.same({ { "New" } }, more)
        assert.are.same({ 1, 3 }, all) -- issue #331: everything but what is to stay
        local _, removeAt = KeywordTree.changes({ "Places|Paris", "Paris" }, {}, { { "Paris" } })
        assert.are.same({ 2 }, removeAt)
    end)
end)

describe("KeywordTree.pathOf", function()
    it("names a keyword parent first", function()
        local function kw(name, parent)
            return { getName = function() return name end, getParent = function() return parent end }
        end
        assert.are.equal("A|B|C", KeywordTree.pathOf(kw("C", kw("B", kw("A")))))
    end)
end)

-- Issue #325: the walk yields by the clock while it reads names, and calls that overlap share one walk.
describe("KeywordTree.paths", function()
    local clock, yields, walks, onYield, catalog
    local sdk = helper.sdk

    local function kw(name, kids)
        return { getName = function() clock = clock + 0.002 return name end, getChildren = function() return kids or {} end }
    end

    before_each(function()
        clock, yields, walks, onYield = 1000, 0, 0, nil
        _G.LrCAVG_KeywordPaths, _G.LrCAVG_KeywordWrites, _G.LrCAVG_KeywordWalk = nil, nil, nil
        sdk.LrDate.currentTime = function() return clock end
        sdk.LrTasks.yield = function() yields = yields + 1 if onYield then onYield() end end
        local kids = {}
        for i = 5000, 1, -1 do kids[#kids + 1] = kw(string.format("K%04d", i)) end
        local top = { kw("b"), kw("A", kids) }
        catalog = { getKeywords = function() walks = walks + 1 return top end }
    end)
    after_each(function() sdk.LrTasks.yield, sdk.LrTasks.sleep = function() end, function() end end)

    it("yields while it reads one long list of names, and keeps order and paths", function()
        local paths, cached = KeywordTree.paths(catalog, false)
        assert.is_false(cached)
        assert.are.equal(5002, #paths)
        assert.are.same({ "A", "A|K0001", "A|K0002" }, { paths[1], paths[2], paths[3] })
        assert.are.same({ "A|K5000", "b" }, { paths[5001], paths[5002] })
        assert.is_true(yields >= 150) -- 10 s of names, a yield at least every 0.06 s
        assert.truthy(log.lines[#log.lines]:find("walk done after 100%d%d ms, 5002 keywords, longest list 5000"))
        local again
        again, cached = KeywordTree.paths(catalog, false)
        assert.are.equal(paths, again)
        assert.is_true(cached)
        assert.are.equal(1, walks)
    end)

    -- Two tasks: the second asks at the first's first yield; its sleeps hand the turn back.
    local function overlapping(meanwhile)
        local first, second
        local one = coroutine.create(function() first = KeywordTree.paths(catalog, true) end)
        local two = coroutine.create(function() second = KeywordTree.paths(catalog, true) end)
        sdk.LrTasks.yield = function() coroutine.yield() end
        sdk.LrTasks.sleep = function() coroutine.yield() end
        local plain = sdk.LrTasks.pcall
        sdk.LrTasks.pcall = function(f, ...) return true, f(...) end -- Lua 5.1's pcall cannot be yielded across
        assert(coroutine.resume(one))
        if meanwhile then meanwhile() end
        while coroutine.status(one) ~= "dead" or coroutine.status(two) ~= "dead" do
            for _, co in ipairs({ two, one }) do
                if coroutine.status(co) ~= "dead" then assert(coroutine.resume(co)) end
            end
        end
        sdk.LrTasks.pcall = plain
        return first, second
    end

    it("makes one walk for two calls that overlap", function()
        local first, second = overlapping()
        assert.are.equal(1, walks)
        assert.are.equal(first, second)
        assert.are.equal(first, _G.LrCAVG_KeywordPaths.paths)
    end)

    it("does not share or keep a walk a keyword write overtook", function()
        local first, second = overlapping(KeywordTree.forget)
        assert.are.equal(2, walks)
        assert.are_not.equal(first, second)
        assert.are.equal(second, _G.LrCAVG_KeywordPaths.paths)
    end)

    it("does not wait for a walk whose task is gone", function()
        _G.LrCAVG_KeywordWalk = { at = clock - 61, gap = 0, siblings = 0 }
        assert.are.equal(5002, #KeywordTree.paths(catalog, true))
    end)

    it("raises what the walk raised, and the next call walks again", function()
        local real = catalog.getKeywords
        catalog.getKeywords = function() error("no catalog", 0) end
        local ok, why = pcall(KeywordTree.paths, catalog, true)
        assert.is_false(ok)
        assert.are.equal("no catalog", why)
        catalog.getKeywords = real
        assert.are.equal(5002, #KeywordTree.paths(catalog, true))
    end)
end)
