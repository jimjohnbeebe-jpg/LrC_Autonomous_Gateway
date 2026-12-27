-- Issue #357: apply_preset's amount reaches photo:applyDevelopPreset as its 3rd argument, and only when given.
local helper = require 'spec_helper'

describe("Presets.apply and the amount", function()
    local Presets, calls, own

    before_each(function()
        calls, own = {}, {}
        _G._PLUGIN = own
        local function preset(uuid) return { getName = function() return uuid end, getUuid = function() return uuid end, getFile = function() end } end
        local app = import("LrApplication")
        app.developPresetFolders = function() return { { getName = function() return "User Presets" end, getDevelopPresets = function() return { preset("U") } end } } end
        app.getDevelopPresetsForPlugin = function() return { preset("P") } end
        import("LrDate").currentTime = function() return 0 end
        local photo = { applyDevelopPreset = function(_, _, ...) calls[#calls + 1] = { n = select("#", ...), ... } end }
        Presets = helper.load('Presets', { Log = helper.log(), Photos = { missing = function() end },
            Develop = { writeTarget = function() return {}, photo, "U1" end, readSettings = function() return {} end },
            Gate = { write = function(_, _, f) f(); return "executed" end } })
    end)
    after_each(function() _G._PLUGIN = nil end)

    local function apply(uuid, scope, amount)
        return Presets.apply({ photo_uuid = "U1", preset_uuid = uuid, scope = scope, history_name = "AVG preset", amount = amount })
    end

    it("passes the amount after the plug-in, nil for a preset that is not ours", function()
        apply("U", "lightroom", 50); apply("P", "plugin", 0)
        assert.are.same({ { n = 2, nil, 50 }, { n = 2, own, 0 } }, calls)
    end)

    it("calls as before without one", function()
        apply("U", "lightroom"); apply("P", "plugin")
        assert.are.same({ { n = 0 }, { n = 1, own } }, calls)
    end)

    it("refuses an amount out of range before anything else", function()
        for _, bad in ipairs({ -1, 201, 50.5, "50" }) do
            local r, err = Presets.apply({ amount = bad })
            assert.is_nil(r)
            assert.are.equal("amount must be an integer from 0 to 200", err.message)
        end
        assert.are.equal(0, #calls)
    end)
end)
