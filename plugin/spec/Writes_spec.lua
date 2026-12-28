-- write_status (GitHub issue #309 group 4): what the plugin remembers of the commands sent with `keep`, through Dispatch.
local helper = require 'spec_helper'
local Json = require 'Json'

describe("Writes", function()
    local Writes, Dispatch, S
    local handlers = {
        good = function() return { ok = true } end,
        refuse = function() return nil, { code = "unknown_photo", message = "no", recoverable = false } end,
        boom = function() error("it broke") end,
        gate = function() return { write_error = "busy" } end,
        said = function() return { status = "failed" } end,
        not_tried = function() return { refused = "original_offline" } end,
    }

    before_each(function()
        _G.LrCAVG_Writes = nil
        Writes = helper.load('Writes', {})
        Dispatch = helper.load('Dispatch', { Log = helper.log(), Json = Json, Writes = Writes, Locks = { refusal = function() end } })
        S = { token = "t", tokenFile = "f", handled = 0, failed = 0, malformed = 0, unauthorized = 0 }
    end)

    local function run(id, name, keep, token)
        Dispatch.handleLine(S, handlers, function() end, Json.encode({ type = "cmd", id = id, name = name, token = token or "t", keep = keep, payload = {} }))
    end
    local function states(ids)
        local out = {}
        for _, c in ipairs(Writes.status({ ids = ids }).commands) do out[#out + 1] = c.id .. " " .. c.state .. " " .. tostring(c.code or c.write_error or c.refused or c.status) end
        return out
    end

    it("remembers how a kept command ended, and nothing of the others", function()
        run("a", "good", true)
        run("b", "refuse", true)
        run("c", "boom", true)
        run("d", "gate", true)
        run("e", "good", nil)
        run("g", "not_tried", true)
        run("h", "said", true)
        run("f", "good", true, "wrong token")
        assert.are.same({ "a answered nil", "b failed UNKNOWN_PHOTO", "c failed PLUGIN_ERROR", "d answered busy", "g answered original_offline", "h answered failed" },
            states({ "a", "b", "c", "d", "e", "f", "g", "h" }))
    end)

    it("says running while the handler runs, and survives a reload of the module", function()
        handlers.slow = function()
            assert.are.same({ "s running nil" }, states({ "s" }))
            return {}
        end
        run("s", "slow", true)
        Writes = helper.load('Writes', {})
        assert.are.same({ "s answered nil" }, states({ "s" }))
    end)

    it("forgets the oldest finished command over the limit, never a running one", function()
        Writes.LIMIT = 2
        Writes.begin("r", "good")
        for _, id in ipairs({ "1", "2", "3" }) do
            Writes.begin(id, "good")
            Writes.finish(id, true, {}, nil)
        end
        assert.are.same({ "r running nil", "2 answered nil", "3 answered nil" }, states({ "r", "1", "2", "3" }))
    end)

    it("refuses anything but a short list of ids", function()
        local r, err = Writes.status({})
        assert.is_nil(r)
        assert.are.equal("bad_request", err.code)
    end)
end)
