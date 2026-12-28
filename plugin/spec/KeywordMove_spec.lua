-- KeywordMove (issue #376): moves over a small tree of stub keywords, the refusals that write nothing, and the flag.
local helper = require 'spec_helper'

describe("KeywordMove.edit", function()
    local KeywordMove, KeywordTree, root, ids, gate, moves
    local sdk = helper.sdk

    local function kw(name, parent)
        ids = ids + 1
        local k = { localIdentifier = ids, name = name, parent = parent, kids = {}, export = true }
        function k.getName() return k.name end
        function k.getParent() return k.parent end
        function k.getChildren() return k.kids end
        function k.getPhotos() return { {}, {} } end
        function k.getAttributes() return { keywordName = k.name, includeOnExport = k.export, synonyms = { "S" } } end
        function k.setAttributes(_, a)
            if a.includeOnExport ~= nil then k.export = a.includeOnExport end
            return true
        end
        function k.setParent(_, to)
            moves = moves + 1
            if gate.refuses and gate.open then error("not in a gate", 0) end
            if gate.never then error("no", 0) end
            local from = k.parent and k.parent.kids or root
            for i, c in ipairs(from) do if c == k then table.remove(from, i) end end
            k.parent = to
            table.insert(to and to.kids or root, k)
        end
        table.insert(parent and parent.kids or root, k)
        return k
    end

    local heron, birds
    before_each(function()
        root, ids, moves, gate = {}, 0, 0, {}
        sdk.LrDate = sdk.LrDate or {}
        sdk.LrDate.currentTime = function() return 0 end
        _G.LrCAVG_KeywordWrites = 0
        local catalog = {
            getKeywords = function() return root end,
            createKeyword = function(_, name, _, _, parent)
                if name == gate.noKeyword then error("no " .. name, 0) end
                return kw(name, parent)
            end,
        }
        import("LrApplication").activeCatalog = function() return catalog end
        local stubs = { Log = helper.log(), Gate = { run = function(_, _, f)
            if gate.busy then error("busy", 0) end
            gate.open = true
            local ok, err = pcall(f)
            gate.open = false
            if not ok then error(err, 0) end
        end } }
        package.loaded.KeywordTree = nil
        KeywordTree = helper.load('KeywordTree', stubs)
        stubs.KeywordTree = KeywordTree
        KeywordMove = helper.load('KeywordMove', stubs)
        birds = kw("Birds")
        heron = kw("Heron")
        kw("Grey", heron)
    end)

    it("moves a keyword with what is below it and drops the kept tree", function()
        local r = KeywordMove.edit({ path = "heron", parent_path = "birds" })
        assert.are.same({ path = "Heron", include_on_export = true, children = 1, photo_count = 2 }, r.before)
        assert.are.same({ path = "Birds|Heron", include_on_export = true, children = 1, photo_count = 2 }, r.after)
        assert.is_nil(r.write_error)
        assert.are.same({}, r.created)
        assert.are.equal(1, _G.LrCAVG_KeywordWrites)
        assert.are.equal("Heron", KeywordMove.edit({ path = "Birds|Heron", parent_path = "" }).after.path)
    end)

    it("makes missing parents only when asked, and names them", function()
        local _, err = KeywordMove.edit({ path = "Heron", parent_path = "Birds|Waders|Long" })
        assert.are.equal("unknown_parent", err.code)
        assert.are.equal(0, #birds.kids)
        local r = KeywordMove.edit({ path = "Heron", parent_path = "Birds|Waders|Long", create_parents = true })
        assert.are.same({ "Birds|Waders", "Birds|Waders|Long" }, r.created)
        assert.are.equal("Birds|Waders|Long|Heron", r.after.path)
    end)

    it("names the parents made before one failed, and moves nothing", function()
        gate.noKeyword = "Long"
        local r = KeywordMove.edit({ path = "Heron", parent_path = "Birds|Waders|Long", create_parents = true, include_on_export = false })
        assert.are.same({ "Birds|Waders" }, r.created)
        assert.is_truthy(r.write_error:find("no Long", 1, true))
        assert.are.equal("Heron", r.after.path)
        assert.is_true(r.after.include_on_export)
        assert.are.equal(0, moves)
        gate.noKeyword = "Ducks"
        local _, err = KeywordMove.edit({ path = "Heron", parent_path = "Ducks", create_parents = true })
        assert.are.equal("write_failed", err.code)
    end)

    it("refuses itself, a keyword below it and a taken name, and writes nothing", function()
        kw("heron", birds)
        for want, code in pairs({ ["Heron"] = "move_into_itself", ["Heron|Grey"] = "move_into_itself", ["Heron|Grey|New"] = "move_into_itself", ["Birds"] = "keyword_exists" }) do
            local r, err = KeywordMove.edit({ path = "Heron", parent_path = want, create_parents = true })
            assert.is_nil(r)
            assert.are.equal(code, err.code)
        end
        assert.are.equal(0, moves)
        assert.are.equal(0, _G.LrCAVG_KeywordWrites)
    end)

    it("does not move a keyword that is there already", function()
        assert.are.equal("Heron", KeywordMove.edit({ path = "Heron", parent_path = "" }).after.path)
        assert.are.equal(0, moves)
    end)

    it("tries once more outside the gate when Lightroom refuses inside it, but not when the gate was busy", function()
        gate.refuses = true
        local r = KeywordMove.edit({ path = "Heron", parent_path = "Birds" })
        assert.are.equal("Birds|Heron", r.after.path)
        assert.is_nil(r.write_error)
        assert.are.equal(2, moves)
        gate = { busy = true }
        r = KeywordMove.edit({ path = "Birds|Heron", parent_path = "" })
        assert.are.equal("busy", r.write_error)
        assert.are.equal(2, moves)
    end)

    it("leaves the flag alone when the move fails", function()
        gate.never = true
        local r = KeywordMove.edit({ path = "Heron", parent_path = "Birds", include_on_export = false })
        assert.are.equal("no", r.write_error)
        assert.is_true(heron.export)
        assert.are.equal("Heron", r.after.path)
    end)

    it("sets the flag and reads it back; needs one of the two", function()
        local r = KeywordMove.edit({ path = "Heron", include_on_export = false })
        assert.is_true(r.before.include_on_export)
        assert.is_false(r.after.include_on_export)
        assert.are.equal(1, _G.LrCAVG_KeywordWrites)
        local _, err = KeywordMove.edit({ path = "none" })
        assert.are.equal("bad_request", err.code)
        assert.is_truthy(err.message:find("parent_path or include_on_export", 1, true))
    end)

    it("details: flag, synonyms, and person for a face tag only", function()
        assert.are.same({ include_on_export = true, synonyms = { "S" } }, KeywordMove.details(heron))
        heron.getAttributes = function() return { includeOnExport = false, keywordType = "person" } end
        assert.are.same({ include_on_export = false, synonyms = {}, person = true }, KeywordMove.details(heron))
    end)
end)
