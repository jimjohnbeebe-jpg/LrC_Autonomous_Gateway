-- Library.replaceKeywords (issue #331): a photo's own keywords come off by object, in one write gate with the new ones.
local helper = require 'spec_helper'

describe("Library.replaceKeywords", function()
    local Library, held, gates, forgot, raises

    before_each(function()
        held, gates, forgot, raises = { { path = "bird" }, { path = "Any|x" } }, 0, 0, false
        local photo = {
            addKeyword = function(_, k) held[#held + 1] = k end,
            removeKeyword = function(_, k)
                for i, h in ipairs(held) do if h == k then table.remove(held, i) return end end
            end,
        }
        import("LrApplication").activeCatalog = function() return {
            createKeyword = function(_, name) return { path = name } end,
        } end
        local Tree = helper.load('KeywordTree', { Log = helper.log() })
        Tree.ofPhoto = function()
            local out = { paths = {}, objects = {} }
            for i, k in ipairs(held) do out.paths[i], out.objects[i] = k.path, k end
            return out
        end
        Tree.resolve = function() return {}, {} end
        Tree.forget = function() forgot = forgot + 1 end
        Library = helper.load('Library', {
            KeywordTree = Tree,
            Photos = { find = function() return photo, { uuid = "U1" } end, gpsOf = function() end },
            Gate = { run = function(_, _, fn) gates = gates + 1 if raises then error("busy") end fn() end },
        })
    end)

    local function run(keywords, confirm) return Library.replaceKeywords({ photo_uuid = "U1", keywords = keywords, confirm = confirm }) end

    it("leaves exactly the keywords given, in one write", function()
        local r = run({ "Bird", "New" }, true)
        assert.are.same({ "bird", "Any|x" }, r.before)
        assert.are.same({ "bird", "New" }, r.after)
        assert.are.equal(1, gates)
        assert.are.equal(1, forgot)
    end)

    it("clears them all with an empty list, and writes nothing when there are none", function()
        assert.are.same({}, run({}, true).after)
        assert.are.same({}, run({}, true).before)
        assert.are.equal(1, gates)
    end)

    it("refuses without confirm or a list, and writes nothing", function()
        for _, args in ipairs({ { {}, nil }, { nil, true }, { { "A||B" }, true } }) do
            local r, err = run(args[1], args[2])
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
        assert.are.equal(0, gates)
    end)

    it("still answers with before when the write raises", function()
        raises = true
        local r = run({}, true)
        assert.are.same({ "bird", "Any|x" }, r.before)
        assert.is_truthy(r.write_error)
    end)
end)
