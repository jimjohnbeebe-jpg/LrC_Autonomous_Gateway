-- set_rating, set_flag and set_color_label (issue #418): `before` is the value held when the write gate came, for
-- lr_undo_marks goes back to it.
local helper = require 'spec_helper'

describe("a plain mark write", function()
    local commands, held, whileWaiting, writes, busy
    local KINDS = {
        { "rating", "rating", 4, 2, 0 },
        { "flag", "pickStatus", 1, -1, 0 },
        { "label", "colorNameForLabel", "red", "blue", "none" },
    }

    before_each(function()
        held, whileWaiting, writes, busy = {}, function() end, 0, false
        local photo = {
            getRawMetadata = function(_, key) return held[key] end,
            getFormattedMetadata = function(_, key) return held[key] end,
            setRawMetadata = function(_, key, value) writes = writes + 1; held[key] = value end,
        }
        import("LrApplication").activeCatalog = function() return helper.catalog() end
        local Photos = helper.load('Photos', {})
        Photos.find = function() return photo, { uuid = "U1", filename = "a.NEF" } end
        local with = { Photos = Photos, Gate = { run = function(_, _, fn)
            whileWaiting()
            if busy then error("the catalog stayed busy", 0) end
            fn()
        end } }
        local Library, Metadata = helper.load('Library', with), helper.load('Metadata', with)
        commands = { rating = Library.setRating, flag = Metadata.setFlag, label = Metadata.setColorLabel }
    end)

    local function set(kind, value) return commands[kind]({ photo_uuid = "U1", [kind] = value }) end

    it("answers the value the user set while it waited for the gate as the one before", function()
        for _, k in ipairs(KINDS) do
            whileWaiting = function() held[k[2]] = k[4] end
            local r = set(k[1], k[3])
            assert.are.same({ k[4], k[3] }, { r.before, r.after })
        end
        assert.are.equal(3, writes)
    end)

    it("writes nothing when the user set the same value meanwhile", function()
        for _, k in ipairs(KINDS) do
            whileWaiting = function() held[k[2]] = k[3] end
            local r = set(k[1], k[3])
            assert.are.same({ k[3], k[3] }, { r.before, r.after })
        end
        assert.are.equal(0, writes)
    end)

    it("says so when the gate never came", function()
        busy = true
        for _, k in ipairs(KINDS) do
            local r = set(k[1], k[3])
            assert.are.same({ k[5], k[5], "the catalog stayed busy" }, { r.before, r.after, r.write_error })
        end
        assert.are.equal(0, writes)
    end)
end)
