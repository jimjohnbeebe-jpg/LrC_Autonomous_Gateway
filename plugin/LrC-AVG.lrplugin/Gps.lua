-- set_gps (GitHub issue #60, plugin 0.10.0; moved here from Library.lua with issue #352): one photo's position, and
-- since #352 its altitude (meters) and the camera's direction (degrees), each set, cleared or left alone on its own.
--
-- set_gps { photo_uuid, latitude + longitude | clear, altitude | clear_altitude, direction | clear_direction }.
--   setRawMetadata takes "gps", a table, 'Pass nil to "unset"'; "gpsAltitude", a number in meters; and "gpsImgDirection",
--   a number in degrees of which "only up to four digits beyond the decimal point are stored"; getRawMetadata reads the
--   three back [handle: https://lrc.mcor.dev/modules/LrPhoto.html, setRawMetadata and getRawMetadata, read 2026-12-28].
--   The reference says nil clears "gps" only. Probe P7 in Lightroom 16.1 found that nil clears the other two as well, that
--   both stay when the position is changed or cleared, and that Lightroom takes any number (a direction of 400), so the
--   range is checked here [handle: docs\reports\phase11\METADATA-352-359.md, "Pre-run findings"].
-- before and after are the position, `false` for none; before_more and after_more hold altitude and direction, `false`
-- for none. They are apart so that an engine older than #352 still reads the answer.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Photos = require 'Photos'

local Gps = {}

-- The numbers beside the position: the payload's name for each, with its SDK key.
Gps.MORE = { altitude = "gpsAltitude", direction = "gpsImgDirection" }

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

local function within(v, low, high)
    return type(v) == "number" and v == v and v >= low and v <= high
end

-- The photo's position, altitude and direction, `false` for each it has not got; or nil plus the error.
local function read(catalog, photo)
    local ok, out
    catalog:withReadAccessDo(function()
        ok, out = LrTasks.pcall(function()
            local t = { position = Photos.position(photo:getRawMetadata("gps")) or false }
            for name, key in pairs(Gps.MORE) do t[name] = photo:getRawMetadata(key) or false end
            return t
        end)
    end)
    if not ok then return nil, tostring(out) end
    return out
end

local function samePlace(a, b)
    if a == false or b == false then return a == b end
    return a.latitude == b.latitude and a.longitude == b.longitude
end

-- What the payload asks for: position, altitude and direction, each a value, `false` to clear, or nil to leave alone.
-- Returns nil plus the reason when a value is wrong or nothing is asked.
local function asked(payload)
    local want = {}
    if payload.clear == true then
        want.position = false
    elseif payload.latitude ~= nil or payload.longitude ~= nil then
        if not (within(payload.latitude, -90, 90) and within(payload.longitude, -180, 180)) then
            return nil, "latitude must be a number from -90 to 90 and longitude from -180 to 180, or clear must be true"
        end
        want.position = { latitude = payload.latitude, longitude = payload.longitude }
    end
    if payload.clear_altitude == true then want.altitude = false
    elseif payload.altitude ~= nil then
        if not within(payload.altitude, -100000, 100000) then return nil, "altitude must be a number of meters" end
        want.altitude = payload.altitude
    end
    if payload.clear_direction == true then want.direction = false
    elseif payload.direction ~= nil then
        if not within(payload.direction, 0, 360) then return nil, "direction must be a number of degrees from 0 to 360" end
        want.direction = payload.direction
    end
    if next(want) == nil then return nil, "give a position, an altitude or a direction, or clear one" end
    return want
end

-- The position goes first, so that whatever Lightroom does to the other two with it, a value asked for is written after.
local function write(catalog, photo, want, before)
    Gate.run(catalog, "AVG set GPS", function()
        local moves = want.position ~= nil and not samePlace(want.position, before.position)
        if moves then photo:setRawMetadata("gps", want.position or nil) end
        for _, name in ipairs({ "altitude", "direction" }) do
            if want[name] ~= nil and (moves or want[name] ~= before[name]) then
                photo:setRawMetadata(Gps.MORE[name], want[name] or nil)
            end
        end
    end)
end

local function more(values)
    return values and { altitude = values.altitude, direction = values.direction } or nil
end

function Gps.set(payload)
    local want, why = asked(payload)
    if not want then return fail("bad_request", why) end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, err = read(catalog, photo)
    if not before then return fail("read_failed", "gps: " .. err, true) end
    local held = (want.position == nil or samePlace(want.position, before.position))
        and (want.altitude == nil or want.altitude == before.altitude)
        and (want.direction == nil or want.direction == before.direction)
    local writeErr
    if not held then
        local ok, raised = LrTasks.pcall(write, catalog, photo, want, before)
        if not ok then writeErr = tostring(raised) end
    end
    local after, afterErr = read(catalog, photo)
    return { uuid = d.uuid, filename = d.filename, before = before.position, before_more = more(before),
        after = after and after.position, after_more = more(after), write_error = writeErr, after_error = afterErr }
end

return Gps
