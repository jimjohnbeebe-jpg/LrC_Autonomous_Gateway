-- EnhanceProbe.lua (issues #355, #356, a spike for `npm run ai-panels:probe`): one call at most, only on the photo active
-- in Lightroom, what it raises answered and not raised, the callback's time told once it ran.
local helper = require 'spec_helper'

describe("enhance_probe", function()
    local LDC, EnhanceProbe, calls, active, photo, now, callback

    before_each(function()
        calls, photo, now, callback = {}, {}, 0, nil
        active = photo
        import("LrDate").currentTime = function() return now end
        import("LrApplication").activeCatalog = function() return { getTargetPhoto = function() return active end } end
        import("LrApplication").versionString = function() return "15.2" end
        LDC = import("LrDevelopController")
        LDC.setEnhance = function(...) calls[#calls + 1] = { ... }; now = now + 0.2 end
        LDC.toggleReflectionRemoval = function(amount, quality, done) calls[#calls + 1] = { amount, quality }; callback = done end
        LDC.changeReflectionRemovalAmount = function() error("not now", 0) end
        LDC.changeReflectionRemovalQuality = function() end
        LDC.getEnhancePanelState = function() return { denoiseState = false, denoiseAmount = 50, odd = {} } end
        LDC.getReflectionRemovalPanelState = function() error("no panel", 0) end
        LDC.goToRemove = function(...) calls[#calls + 1] = { select('#', ...), select(2, ...) } end
        LDC.getSelectedTool = function() return "dust" end
        helper.load('Needs')
        EnhanceProbe = helper.load('EnhanceProbe', { Log = helper.log(),
            Photos = { find = function(_, uuid) return uuid == "U1" and photo or nil, uuid == "U1" and { uuid = "U1" } or { code = "unknown_photo" } end } })
    end)

    it("makes the call and answers both panels' plain fields", function()
        local r = EnhanceProbe.run({ photo_uuid = "U1", act = { call = "enhance", name = "superRes", value = true } })
        assert.are.same({ { "superRes", true } }, calls)
        assert.are.equal(200, r.call_ms)
        assert.are.same({ denoiseState = false, denoiseAmount = 50 }, r.enhance)
        assert.is_nil(r.reflection)
        assert.are.equal("no panel", r.reflection_error)
        assert.are.equal("dust", r.tool)
        assert.is_nil(EnhanceProbe.run({ photo_uuid = "U1" }).call_ms)
        assert.are.equal(1, #calls)
    end)

    it("opens the Remove tool at Reflection Removal", function()
        EnhanceProbe.run({ photo_uuid = "U1", act = { call = "remove_panel" } })
        assert.are.same({ { 2, "reflectionRemoval" } }, calls)
    end)

    it("tells the callback's time once it ran, and what a call raised", function()
        assert.is_nil(EnhanceProbe.run({ photo_uuid = "U1", act = { call = "reflection", amount = 100, quality = "best" } }).callback_ms)
        now = 3
        callback()
        assert.are.equal(3000, EnhanceProbe.run({ photo_uuid = "U1" }).callback_ms)
        local r = EnhanceProbe.run({ photo_uuid = "U1", act = { call = "reflection_amount", amount = 1 } })
        assert.are.equal("not now", r.error)
        assert.is_nil(r.callback_ms)
    end)

    it("calls nothing for another photo, a wrong call or an older Lightroom", function()
        active = {}
        local _, err = EnhanceProbe.run({ photo_uuid = "U1", act = { call = "enhance", name = "superRes", value = true } })
        assert.are.equal("target_mismatch", err.code)
        active = photo
        for _, act in ipairs({ { call = "x" }, { call = "enhance", name = "x", value = true }, { call = "enhance", name = "denoise" } }) do
            _, err = EnhanceProbe.run({ photo_uuid = "U1", act = act })
            assert.are.equal("bad_request", err.code)
        end
        LDC.setEnhance = nil
        _, err = EnhanceProbe.run({ photo_uuid = "U1" })
        assert.are.equal("feature_unavailable", err.code)
        assert.are.equal(0, #calls)
    end)
end)
