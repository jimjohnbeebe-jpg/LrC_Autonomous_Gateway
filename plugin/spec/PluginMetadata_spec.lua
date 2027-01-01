-- PluginMetadata.lua: the stamp of an accepted session is written in the private gate, which Lightroom's undo passes over;
-- a score the user asked for stays in the named gate, as a step that can be undone.
local helper = require 'spec_helper'

describe("PluginMetadata.set", function()
    local PluginMetadata, gates, busy, fields

    before_each(function()
        _G._PLUGIN = { id = "com.lrcavg.gateway.dev" }
        gates, busy, fields = {}, false, {}
        local photo = {
            getPropertyForPlugin = function(_, _, id) return fields[id] end,
            setPropertyForPlugin = function(_, _, id, value) fields[id] = value end,
        }
        local function gate(name, fn)
            gates[#gates + 1] = name
            if busy then return "aborted" end
            fn()
            return "executed"
        end
        local catalog = helper.catalog({
            withWriteAccessDo = function(_, _, fn) return gate("undoable", fn) end,
            withPrivateWriteAccessDo = function(_, fn) return gate("private", fn) end,
        })
        import("LrApplication").activeCatalog = function() return catalog end
        PluginMetadata = helper.load('PluginMetadata', { Gate = helper.load('Gate'), Locks = {},
            Photos = { find = function() return photo, { uuid = "U", filename = "a.NEF", edit_protected = false } end } })
    end)
    after_each(function() _G._PLUGIN = nil end)

    it("keeps the stamp off the undo stack, and the score on it", function()
        local r = PluginMetadata.set({ photo_uuid = "U", fields = { avgSession = "s1", avgLook = "look" } })
        assert.are.same({ "s1", "look" }, { r.after.avgSession, r.after.avgLook })
        PluginMetadata.set({ photo_uuid = "U", fields = { aiScore = "87" } })
        PluginMetadata.set({ photo_uuid = "U", fields = { aiScore = "88", avgSession = "s2" } })
        assert.are.same({ "private", "undoable", "undoable" }, gates)
    end)

    it("says so when the catalog stays busy", function()
        busy = true
        local r = PluginMetadata.set({ photo_uuid = "U", fields = { avgSession = "s1" } })
        assert.is_truthy(r.write_error:find("busy"))
        assert.are.equal("", r.after.avgSession)
    end)
end)
