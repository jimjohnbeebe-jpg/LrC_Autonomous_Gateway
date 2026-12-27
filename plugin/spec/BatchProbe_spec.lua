-- BatchProbe.lua (issue #347, a spike for `npm run batch:probe`): nothing is written unless every photo is found, the
-- catalog route writes all in one gate, the photo route one gate each, the paste route copies before it pastes, and what
-- a call raises is answered, not raised.
local helper = require 'spec_helper'

describe("batch_probe", function()
    local BatchProbe, gates, writes, catalog, calls, copied, refused

    local function photo(id)
        return { isAvailableForEditing = function() return id ~= "B" end,
            applyDevelopSettings = function(_, _, _, flatten, update_ai)
                if id == "B" then error("locked", 0) end
                writes[#writes + 1] = id
                calls[#calls + 1] = { flatten, update_ai }
            end }
    end

    before_each(function()
        gates, writes, calls, copied, refused = 0, {}, {}, true, nil
        import("LrDate").currentTime = function() return 0 end
        catalog = {
            applyDevelopSettings = function(_, photos) writes[#writes + 1] = "all " .. #photos end,
            copySettingsOfActiveSelection = function()
                writes[#writes + 1] = "copy"
                return copied
            end,
            pasteSettings = function(_, photos, update_ai, replace)
                writes[#writes + 1] = "paste " .. #photos
                calls[#calls + 1] = { update_ai, replace }
                return true
            end,
        }
        import("LrApplication").activeCatalog = function() return catalog end
        local photos = { A = photo("A"), B = photo("B") }
        BatchProbe = helper.load('BatchProbe', {
            DevelopSession = { withPhoto = function(_, _, _, fn) return fn() end },
            Log = helper.log(),
            Gate = { write = function(_, _, fn) gates = gates + 1; fn(); return "executed" end },
            Needs = { check = function() return not refused, refused end, release = function() return true end, kind = function() end },
            Photos = { find = function(_, uuid)
                if photos[uuid] then return photos[uuid], {} end
                return nil, { code = "unknown_photo" }
            end },
        })
    end)

    local function run(route, uuids, update_ai, replace_masks)
        return BatchProbe.run({ route = route, photo_uuids = uuids, settings = { x = 1 }, history_name = "AVG t",
            update_ai = update_ai == true, replace_masks = replace_masks, source_uuid = "A" })
    end

    it("paste: copies, then pastes on all with update_ai and replace_masks", function()
        local result = run("paste", { "A", "B" }, true, true)
        assert.same({ "copy", "paste 2" }, writes)
        assert.same({ { true, true } }, calls)
        assert.equals(1, gates)
        assert.is_nil(result.error)
    end)

    it("paste: nothing is pasted after a copy that answered false", function()
        copied = false
        local result = run("paste", { "A" })
        assert.same({ "copy" }, writes)
        assert.equals(0, gates)
        assert.matches("copySettingsOfActiveSelection", result.error)
    end)

    it("photo with update_ai passes the 4th and 5th arguments", function()
        run("photo", { "A" }, true)
        assert.same({ { false, true } }, calls)
    end)

    it("writes nothing on a Lightroom without the call", function()
        refused = { code = "feature_unavailable" }
        local result, err = run("catalog", { "A" })
        assert.is_nil(result)
        assert.equals("feature_unavailable", err.code)
        assert.equals(0, gates)
    end)

    it("writes nothing when a photo is not found", function()
        local result, err = run("catalog", { "A", "Z" })
        assert.is_nil(result)
        assert.equals("unknown_photo", err.code)
        assert.equals(0, gates)
    end)

    it("catalog: one gate, one call, the locked photo named", function()
        local result = run("catalog", { "A", "B" })
        assert.same({ "all 2" }, writes)
        assert.equals(1, gates)
        assert.same({ "B" }, result.locked)
        assert.is_nil(result.error)
    end)

    it("photo: a gate per photo, and what one raises does not stop the next", function()
        local result = run("photo", { "B", "A" })
        assert.equals(2, gates)
        assert.same({ "A" }, writes)
        assert.equals("B: locked", result.error)
    end)

    it("refuses an empty list, which is how the check knows this command is there", function()
        local _, err = run("photo", {})
        assert.equals("bad_request", err.code)
    end)
end)
