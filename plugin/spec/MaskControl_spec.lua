-- mask_controller's values (issue #349, color grading): written and confirmed, equal ones left alone, all put back when
-- one is not kept, refused before any write when a value does not read (an older Lightroom). The clock moves by sleep.
local helper = require 'spec_helper'

describe("MaskControl values", function()
    local MaskControl, now, values, writes, keeps

    before_each(function()
        now, values, writes, keeps = 0, { local_A = 0, local_B = 50, local_C = 7 }, {}, nil
        import("LrDate").currentTime = function() return now end
        import("LrTasks").sleep = function(s) now = now + s end
        import("LrApplicationView").getCurrentModuleName = function() return "develop" end
        local LDC = import("LrDevelopController")
        LDC.getValue = function(p) return values[p] end
        LDC.setValue = function(p, v)
            writes[#writes + 1] = p .. "=" .. v
            if not keeps or keeps(p, v) then values[p] = v end
        end
        LDC.getAllMasks = function() return { { ID = "M1" } } end
        LDC.getSelectedMask = function() return "M1" end
        LDC.getSelectedTool = function() return "masking" end
        local Develop = {
            writeTarget = function() return {}, {}, "U1" end,
            target = function() return {}, {}, "U1" end,
            readSettings = function() local t = {}; for k, v in pairs(values) do t[k] = v end; return t end,
        }
        local DevelopSession = {
            waitFor = function(test, seconds)
                local stop = now + seconds
                repeat
                    if test() then return true end
                    now = now + 0.5
                until now > stop
                return false
            end,
            flush = function() end,
        }
        package.loaded.MaskSwatches, package.loaded.MaskSelect = nil, nil
        MaskControl = helper.load('MaskControl', {
            Develop = Develop, DevelopSession = DevelopSession, Log = helper.log(), Needs = {},
            Catalog = { exclusive = function(_, fn) return fn() end },
            DevelopTools = { same = function(a, b) for k, v in pairs(a) do if b[k] ~= v then return false end end return true end },
        })
    end)

    local function run(wanted)
        return MaskControl.run({ target_uuid = "U1", mask_id = "M1", values = wanted, read = { "local_A", "local_B", "local_C" } })
    end

    it("writes what differs, names it in written, and leaves an equal value alone", function()
        local out = run({ local_A = 220, local_B = 50 })
        assert.are.same({ "local_A" }, out.written)
        assert.are.same({ "local_A=220" }, writes)
        assert.are.equal(0, out.before.local_A)
        assert.are.equal(220, out.after.local_A)
    end)

    it("puts every value back when one is not kept", function()
        keeps = function(p, v) return p ~= "local_B" or v == 50 end
        local out, err = run({ local_A = 220, local_B = 90 })
        assert.is_nil(out)
        assert.are.equal("write_not_taken", err.code)
        assert.are.equal(0, values.local_A)
        assert.are.equal(50, values.local_B)
    end)

    it("refuses before any write when a value does not read", function()
        values.local_B = nil
        local out, err = run({ local_A = 220, local_B = 90 })
        assert.is_nil(out)
        assert.are.equal("feature_unavailable", err.code)
        assert.are.same({}, writes)
    end)

    it("refuses a value that is not a number, and a name that is not local_", function()
        local _, err = run({ local_A = "x" })
        assert.are.equal("bad_request", err.code)
        _, err = run({ Exposure2012 = 1 })
        assert.are.equal("bad_request", err.code)
        assert.are.same({}, writes)
    end)
end)
