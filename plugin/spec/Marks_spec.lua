-- Marks.fill (issue #404): a mark is written only on a photo that has none, checked inside the write gate.
local helper = require 'spec_helper'

describe("Marks.fill", function()
    local Marks, held, gates, whileWaiting, busy, raises

    before_each(function()
        held, gates, whileWaiting, busy, raises = {}, 0, nil, nil, nil
        local photo = {
            getRawMetadata = function(_, key) return held[key] end,
            getFormattedMetadata = function(_, key) return held[key] end,
            setRawMetadata = function(_, key, value) if raises then error(raises, 0) end if key == "rating" and value == 0 then error("Invalid rating: 0", 0) end held[key] = value end,
        }
        import("LrApplication").activeCatalog = function() return helper.catalog() end
        local Photos = helper.load('Photos', {})
        Photos.find = function(_, uuid)
            if uuid ~= "U1" then return nil, { code = "unknown_photo" } end
            return photo, { uuid = "U1", filename = "a.NEF" }
        end
        Marks = helper.load('Marks', { Photos = Photos, Gate = { write = function(_, _, fn)
            if whileWaiting then whileWaiting() end
            if busy then return nil, { code = "gate_busy" } end
            gates = gates + 1
            fn()
            return "executed"
        end } })
    end)

    local function fill(field, value) return Marks.fill({ photo_uuid = "U1", field = field, value = value }) end

    it("writes each mark on a photo without one", function()
        for _, m in ipairs({ { "rating", 3, "rating", 0 }, { "flag", -1, "pickStatus", 0 }, { "label", "red", "colorNameForLabel", "none" } }) do
            local text = m[1] == "label" and "" or nil -- issue #418
            assert.are.same({ uuid = "U1", filename = "a.NEF", before = m[4], after = m[2], before_text = text, after_text = text }, fill(m[1], m[2]))
            assert.are.equal(m[2], held[m[3]])
        end
        assert.are.equal(3, gates)
    end)

    it("looks at its own field only", function()
        held = { rating = 4, colorNameForLabel = "green" }
        assert.is_nil(fill("flag", 1).status)
        assert.are.same({ rating = 4, colorNameForLabel = "green", pickStatus = 1 }, held)
    end)

    it("passes over a marked photo without opening a write gate", function()
        held = { rating = 5, pickStatus = -1, colorNameForLabel = "blue" }
        for _, m in ipairs({ { "rating", 2, 5 }, { "rating", 0, 5 }, { "flag", 1, -1 }, { "label", "red", "blue" }, { "label", "none", "blue" } }) do
            local r = fill(m[1], m[2])
            assert.are.same({ "already_marked", m[3], m[3] }, { r.status, r.before, r.after })
        end
        assert.are.same({ rating = 5, pickStatus = -1, colorNameForLabel = "blue" }, held)
        assert.are.equal(0, gates)
    end)

    it("does not call a photo passed over when it holds the value asked for", function()
        held = { rating = 3 }
        assert.are.same({ uuid = "U1", filename = "a.NEF", before = 3, after = 3 }, fill("rating", 3))
        assert.are.same({ uuid = "U1", filename = "a.NEF", before = 0, after = 0 }, fill("flag", 0))
        assert.are.equal(0, gates)
    end)

    it("keeps a mark made while it waited for the gate", function()
        for _, m in ipairs({ { "rating", 2, "rating", 5 }, { "flag", 1, "pickStatus", -1 }, { "label", "red", "colorNameForLabel", "white" } }) do
            whileWaiting = function() held[m[3]] = m[4] end
            local r = fill(m[1], m[2])
            assert.are.same({ "already_marked", m[4], m[4] }, { r.status, r.before, held[m[3]] })
        end
        assert.are.equal(3, gates)
    end)

    it("takes a custom label as a mark, by its white color or by its text alone, and gray as none", function()
        for _, h in ipairs({ { colorNameForLabel = "white", label = "Client" }, { colorNameForLabel = "gray", label = "Client" } }) do
            held = h
            local r = fill("label", "red")
            assert.are.same({ "already_marked", "white" }, { r.status, r.before })
        end
        held = { colorNameForLabel = "gray", label = "" }
        assert.are.equal("none", fill("label", "red").before)
        assert.are.equal("red", held.colorNameForLabel)
    end)

    it("says that nothing was written when the gate stays busy", function()
        busy = true
        local r, err = fill("rating", 3)
        assert.is_nil(r)
        assert.are.equal("gate_busy", err.code)
        assert.are.same({}, held)
    end)

    it("gives a write that raised as write_error, with before", function()
        raises = "locked"
        local r = fill("rating", 3)
        assert.are.same({ 0, 0, "locked" }, { r.before, r.after, r.write_error })
    end)

    it("refuses an unknown field, value or photo", function()
        for _, m in ipairs({ { "title", "x" }, { "rating", 6 }, { "rating", 2.5 }, { "rating", nil }, { "flag", 2 }, { "label", "white" } }) do
            local r, err = fill(m[1], m[2])
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
        local _, err = Marks.fill({ photo_uuid = "U2", field = "flag", value = 1 })
        assert.are.equal("unknown_photo", err.code)
    end)
end)
