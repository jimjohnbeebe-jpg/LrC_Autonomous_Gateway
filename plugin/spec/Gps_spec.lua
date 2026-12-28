-- Gps.set (issue #352): position, altitude and direction, each set, cleared or left alone on its own.
local helper = require 'spec_helper'

describe("Gps.set", function()
    local Gps, held, writes, gates, raises

    before_each(function()
        held, writes, gates, raises = {}, {}, 0, nil
        local photo = {
            getRawMetadata = function(_, key) return held[key] end,
            setRawMetadata = function(_, key, value)
                if raises == key then error("no " .. key, 0) end
                writes[#writes + 1] = key
                held[key] = value
                -- As if Lightroom dropped the altitude with the position: a value asked for must be written after it.
                if key == "gps" then held.gpsAltitude = nil end
            end,
        }
        import("LrApplication").activeCatalog = function() return helper.catalog() end
        local Photos = helper.load('Photos', { Log = helper.log() })
        Photos.find = function() return photo, { uuid = "U1", filename = "a.NEF" } end
        Gps = helper.load('Gps', { Photos = Photos, Gate = { run = function(_, _, fn) gates = gates + 1 fn() end } })
    end)

    local function set(args)
        args.photo_uuid = "U1"
        return Gps.set(args)
    end

    it("sets all three, the position first", function()
        local r = set({ latitude = 1, longitude = 2, altitude = 0, direction = 90.5 })
        assert.are.same({ false, { altitude = false, direction = false } }, { r.before, r.before_more })
        assert.are.same({ { latitude = 1, longitude = 2 }, { altitude = 0, direction = 90.5 } }, { r.after, r.after_more })
        assert.are.same({ "gps", "gpsAltitude", "gpsImgDirection" }, writes)
        assert.are.equal(1, gates)
    end)

    it("writes an altitude again that the photo held, after the position that could drop it", function()
        held = { gps = { latitude = 1, longitude = 2 }, gpsAltitude = 5 }
        assert.are.equal(5, set({ latitude = 3, longitude = 4, altitude = 5 }).after_more.altitude)
    end)

    it("leaves alone what is not named", function()
        held = { gps = { latitude = 1, longitude = 2 }, gpsAltitude = 5, gpsImgDirection = 10 }
        local r = set({ clear_direction = true })
        assert.are.same({ { latitude = 1, longitude = 2 }, { altitude = 5, direction = false } }, { r.after, r.after_more })
        assert.are.same({ "gpsImgDirection" }, writes)
    end)

    it("clears the position alone, and shows what went with it", function()
        held = { gps = { latitude = 1, longitude = 2 }, gpsAltitude = 5, gpsImgDirection = 10 }
        local r = set({ clear = true })
        assert.is_false(r.after)
        assert.are.same({ altitude = false, direction = 10 }, r.after_more)
        assert.are.same({ "gps" }, writes)
    end)

    it("writes nothing when the photo already holds it all", function()
        held = { gps = { latitude = 1, longitude = 2 } }
        assert.is_nil(set({ latitude = 1, longitude = 2, clear_altitude = true }).write_error)
        assert.are.equal(0, gates)
    end)

    it("refuses a value out of range, half a position and an empty call before it looks for the photo", function()
        for _, bad in ipairs({ {}, { latitude = 1 }, { latitude = 91, longitude = 0 }, { altitude = "high" }, { altitude = 0 / 0 }, { direction = 361 }, { direction = -1 } }) do
            local r, err = set(bad)
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
        assert.are.equal(0, gates)
    end)

    it("still answers with before and after when the write raises", function()
        held = { gpsAltitude = 5 }
        raises = "gpsAltitude"
        local r = set({ clear_altitude = true })
        assert.are.equal("no gpsAltitude", r.write_error)
        assert.are.same({ 5, 5 }, { r.before_more.altitude, r.after_more.altitude })
    end)
end)
