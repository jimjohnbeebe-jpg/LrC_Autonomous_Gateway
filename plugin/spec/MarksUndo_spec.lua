-- MarksUndo.run (issue #418): a mark goes back only while it holds what the batch left, checked in the write gate; and
-- Marks.unmarked (issue #419): a photo with any mark but LrC-AVG's own of the same cull is left alone.
local helper = require 'spec_helper'

describe("marks", function()
    local Marks, Undo, held, gates, whileWaiting, raises, path

    before_each(function()
        held, gates, whileWaiting, raises, path = {}, 0, nil, nil, "D:\\Photos\\Main.lrcat"
        local photo = {
            getRawMetadata = function(_, key) return held[key] end,
            getFormattedMetadata = function(_, key) return held[key] end,
            setRawMetadata = function(_, key, value)
                if raises then error(raises, 0) end
                if key == "rating" and value == 0 then error("Invalid rating: 0", 0) end -- as Lightroom 16.1 does
                held[key] = value
                if key == "label" then held.colorNameForLabel = value == "Red" and "red" or "white" end
                if key == "colorNameForLabel" then held.label = value == "none" and "" or value end
            end,
        }
        import("LrApplication").activeCatalog = function() return helper.catalog({ getPath = function() return path end }) end
        local Photos = helper.load('Photos', {})
        Photos.find = function() return photo, { uuid = "U1", filename = "a.NEF" } end
        local Gate = { write = function(_, _, fn)
            if whileWaiting then whileWaiting() end
            gates = gates + 1
            fn()
            return "executed"
        end }
        Marks = helper.load('Marks', { Photos = Photos, Gate = Gate })
        Undo = helper.load('MarksUndo', { Photos = Photos, Gate = Gate, Marks = Marks })
    end)

    local function undo(marks) return Undo.run({ photo_uuid = "U1", catalog = "d:\\photos\\main.lrcat", marks = marks }) end
    local function statuses(r)
        local out = {}
        for i, m in ipairs(r.marks) do out[i] = m.status end
        return out
    end

    describe("undo_marks", function()
        it("puts back what still holds the batch's value and keeps what changed since, in one gate", function()
            held = { rating = 3, pickStatus = -1, colorNameForLabel = "none", label = "" }
            local r = undo({ { field = "rating", left = 3, to = 0 }, { field = "flag", left = 1, to = 0 }, { field = "label", left = "red", to = "none" } })
            assert.are.same({ "restored", "changed_since", "already" }, statuses(r))
            assert.is_nil(held.rating)
            assert.are.same({ -1, 1 }, { held.pickStatus, gates })
            assert.are.same({ 3, 0 }, { r.marks[1].before, r.marks[1].after })
            assert.is_nil(r.status)
        end)

        it("brings a custom label back by its text, and tells two custom labels apart", function()
            held = { colorNameForLabel = "red", label = "Red" }
            local mark = { field = "label", left = "red", left_text = "Red", to = "white", to_text = "Client" }
            assert.are.same({ "restored" }, statuses(undo({ mark })))
            assert.are.same({ "white", "Client" }, { held.colorNameForLabel, held.label })
            assert.are.same({ "already" }, statuses(undo({ mark })))
            held.label = "Print"
            assert.are.same({ "changed_since" }, statuses(undo({ mark })))
            assert.are.equal("Print", held.label)
        end)

        it("keeps a mark made while it waited for the gate", function()
            held = { rating = 3 }
            whileWaiting = function() held.rating = 5 end
            local r = undo({ { field = "rating", left = 3, to = 0 } })
            assert.are.same({ "changed_since", "already_marked", 5 }, { r.marks[1].status, r.status, held.rating })
        end)

        it("opens no gate when nothing is to be written", function()
            held = { rating = 5 }
            undo({ { field = "rating", left = 3, to = 0 } })
            assert.are.equal(0, gates)
        end)

        it("refuses in another catalog, and a mark it cannot write", function()
            held = { rating = 3, colorNameForLabel = "red" }
            path = "D:\\Photos\\Other.lrcat"
            local _, err = undo({ { field = "rating", left = 3, to = 0 } })
            assert.are.equal("wrong_catalog", err.code)
            path = "D:\\Photos\\Main.lrcat"
            for _, mark in ipairs({ { field = "title", left = "a", to = "b" }, { field = "rating", left = 3, to = 9 }, { field = "label", left = "red", to = "white" } }) do
                assert.are.equal("bad_request", (select(2, undo({ mark }))).code)
            end
            assert.are.equal(3, held.rating)
        end)

        it("says so when the write raises", function()
            held, raises = { rating = 3 }, "disk"
            assert.are.equal("disk", undo({ { field = "rating", left = 3, to = 0 } }).write_error)
        end)
    end)

    describe("mark_unmarked", function()
        local function mark(field, value, own) return Marks.unmarked({ photo_uuid = "U1", field = field, value = value, own = own }) end

        it("writes on a photo without any mark, and leaves one with another kind of mark alone", function()
            assert.are.equal(3, mark("rating", 3).after)
            held = { pickStatus = 1 }
            local r = mark("rating", 3)
            assert.are.same({ "already_marked", { rating = 0, flag = 1, label = "none" } }, { r.status, r.marks })
            assert.is_nil(held.rating)
        end)

        it("does not count LrC-AVG's own marks of the cull, as long as they are as it left them", function()
            held = { pickStatus = 1, colorNameForLabel = "red", label = "Red" }
            local own = { flag = 1, label = "red", label_text = "Red" }
            assert.are.equal(4, mark("rating", 4, own).after)
            held.rating, held.label = nil, "To print"
            assert.are.equal("already_marked", mark("rating", 4, own).status)
            held = { pickStatus = -1 }
            assert.are.equal("already_marked", mark("rating", 4, own).status)
            held = { rating = 4 }
            assert.are.equal(2, mark("rating", 2, { rating = 4 }).after)
            assert.are.equal(0, mark("rating", 0, { rating = 2 }).after)
        end)

        it("keeps a mark of any kind made while it waited for the gate", function()
            whileWaiting = function() held.colorNameForLabel = "blue" end
            assert.are.equal("already_marked", mark("flag", 1).status)
            assert.is_nil(held.pickStatus)
        end)
    end)
end)
