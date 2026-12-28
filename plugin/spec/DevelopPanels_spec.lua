-- LensBlur.lua, PointColors.lua and Spots.lua (GitHub issue #309) on a stand-in for LrDevelopController: the order of
-- the writes, the waits, the refusals before a write and the tool put back. The clock moves only by sleep.
local helper = require 'spec_helper'

describe("Develop panel commands", function()
    local LDC, lr

    before_each(function()
        lr = { now = 0, values = {}, sets = {}, snapshots = 0, photo = {}, tool = "loupe", spot = nil, stored = 0, spots = {
            { SpotType = "heal", Opacity = 0.8, Seed = 1 }, { SpotType = "clone", Opacity = 1, Seed = 2 } } }
        lr.active = lr.photo
        import("LrDate").currentTime = function() return lr.now end
        import("LrTasks").sleep = function(s) lr.now = lr.now + s end
        import("LrApplication").versionString = function() return "15.6" end
        LDC = import("LrDevelopController")
        LDC.stopTracking = function() end
        LDC.getValue = function(p) return lr.values[p] end
        LDC.setValue = function(p, v)
            lr.sets[#lr.sets + 1] = p .. "=" .. tostring(v)
            if lr.ignore ~= p then lr.values[p], lr.stored = v, lr.stored + 1 end
        end
        LDC.getSelectedLensBlurBokeh = function() return lr.bokeh or "Circle" end
        LDC.setLensBlurBokeh = function(b) lr.sets[#lr.sets + 1] = b; lr.bokeh, lr.stored = b, lr.stored + 1 end
        LDC.getSelectedTool = function() return lr.tool end
        LDC.selectTool = function(t) lr.tool = t end
        LDC.goToRemove = function() lr.tool = "dust" end
        LDC.getAllSpots = function() return lr.spots end
        LDC.getSelectedSpotIndex = function() return lr.spot end
        LDC.setSelectedSpotIndex = function(i) lr.spot = i; return true end
        LDC.getSelectedSpotParams = function() return lr.spots[lr.spot] end
        LDC.setSelectedSpotParams = function(p) assert(lr.tool == "dust"); lr.spots[lr.spot], lr.stored = p, lr.stored + 1 end
        LDC.moveSelectedSpot = function(side, upDown, x, y, source)
            assert(lr.tool == "dust")
            lr.sets[#lr.sets + 1] = table.concat({ side, upDown, x, y, tostring(source) }, " ")
            lr.spots[lr.spot], lr.stored = { SpotType = "heal", Opacity = 0.8, Seed = 1, X = x }, lr.stored + 1
        end
        LDC.setSelectedSpotType = function(kind, ai) lr.sets[#lr.sets + 1] = kind .. " " .. tostring(ai) end
        LDC.gotoNextVariation = function(...) lr.sets[#lr.sets + 1] = "next " .. select("#", ...) end
        LDC.gotoPreviousVariation, LDC.refreshSelectedSpot = function() end, function() end
        LDC.deleteSelectedSpot = function() assert(lr.tool == "dust"); table.remove(lr.spots, lr.spot); lr.stored = lr.stored + 1 end
        for _, name in ipairs({ "getSelectedPointColorSwatchIndex", "selectPointColorSwatch", "addPointColorSwatch", "updateSelectedPointColorSwatch", "deletePointColorSwatch" }) do
            LDC[name] = function(...) lr.sets[#lr.sets + 1] = name .. ":" .. tostring((select(select("#", ...), ...))); return true end
        end
        local catalog = { getTargetPhoto = function() return lr.active end }
        local find = function() return catalog, lr.photo, "U1" end
        local Develop = { target = find, writeTarget = find, readSettings = function() return { n = lr.stored } end,
            createSnapshot = function() lr.snapshots = lr.snapshots + 1; return { snapshot_id = "S1" } end }
        lr.develop = Develop
        helper.load('DevelopSession', { Log = helper.log(), Develop = Develop, Catalog = {}, Folders = {} })
        package.loaded.DevelopSession.withPhoto = function(_, _, _, fn) return fn() end
        helper.load('MaskSwatches')
        helper.load('DevelopTools', { Photos = { missing = function() end }, Gate = {} })
    end)

    local function blur(extra)
        local p = { photo_uuid = "U1", snapshot_name = "AVG pre-lens-blur 1", writes = { { param = "On", value = true }, { param = "Amount", value = 30 } } }
        for k, v in pairs(extra or {}) do p[k] = v end
        return helper.load('LensBlur').set(p)
    end

    it("sets Lens Blur on first, then the values and the bokeh, off last, and names the bokeh around it", function()
        local r = blur({ bokeh = "Ring", off = { param = "On", value = false } })
        assert.are.equal("applied", r.status)
        assert.are.same({ "On=true", "Amount=30", "Ring", "On=false" }, lr.sets)
        assert.are.equal("Circle", r.bokeh_before)
        assert.are.equal("Ring", r.bokeh)
    end)

    it("fails when a value does not read back, waiting within its time, with the snapshot named", function()
        lr.ignore = "Amount"
        local r = blur()
        assert.are.equal("failed", r.status)
        assert.is_truthy(r.reason:find("Amount", 1, true))
        assert.are.equal("S1", r.snapshot.id)
        assert.is_true(lr.now > 15 and lr.now < 30)
    end)

    it("waits for the stored settings, which may lag the controller", function()
        local stored_at
        lr.develop.readSettings = function()
            if #lr.sets < 2 then return { LensBlur = {} } end
            stored_at = stored_at or lr.now + 10
            return { LensBlur = lr.now >= stored_at and { Active = true, FocalRange = "0 0 100 100" } or {} }
        end
        local r = blur({ stored = { key = "LensBlur", fields = { Active = true }, focal = { field = "FocalRange", near = 0, far = 100 } } })
        assert.are.equal("applied", r.status)
        assert.is_true(lr.now >= 10)
    end)

    it("takes a focus range Lightroom writes another way, by its near and far", function()
        LDC.setValue = function(p, v)
            lr.stored = lr.stored + 1
            lr.values[p] = p == "Range" and "0 0 100 100" or v
        end
        lr.values.Range = "0 0 100 100"
        local r = blur({ writes = { { param = "On", value = true }, { param = "Range", value = "-80 0 100 180" } } })
        assert.are.equal("applied", r.status)
        r = blur({ writes = { { param = "On", value = true }, { param = "Range", value = "-70 10 40 120" } } })
        assert.are.equal("failed", r.status)
    end)

    it("writes nothing more once another photo is active", function()
        LDC.setValue = function(p) lr.sets[#lr.sets + 1] = p; lr.active = {} end
        assert.are.equal("failed", blur().status)
        assert.are.same({ "On" }, lr.sets)
    end)

    it("changes the photo's own swatches with isForMasking false, and none when Develop shows another count", function()
        local ask = { photo_uuid = "U1", snapshot_name = "AVG pre-point-color 1", swatches = { param = "PointColors", action = "delete", index = 1, max = 8, count = 1 } }
        local PointColors = helper.load('PointColors')
        local r = PointColors.edit(ask)
        assert.are.equal("skipped", r.status)
        assert.are.equal(0, lr.snapshots)
        lr.values.PointColors = { { SrcHue = 1 } }
        LDC.deletePointColorSwatch = function(all, at, masking) lr.args = { all, at, masking }; lr.values.PointColors = {}; lr.stored = 1; return true end
        assert.are.equal("applied", PointColors.edit(ask).status)
        assert.are.same({ false, 1, false }, lr.args)
    end)

    it("takes no new snapshot when the engine names the one it holds (issue #427)", function()
        lr.values.PointColors = { { SrcHue = 1 } }
        LDC.deletePointColorSwatch = function() lr.values.PointColors = {}; lr.stored = 1; return true end
        local r = helper.load('PointColors').edit({ photo_uuid = "U1", snapshot_name = "AVG pre-color-match 1", snapshot_id = "S9", swatches = { param = "PointColors", action = "delete", index = 1, max = 8, count = 1 } })
        assert.are.equal("applied", r.status)
        assert.are.same({ id = "S9", name = "AVG pre-color-match 1" }, r.snapshot)
        assert.are.equal(0, lr.snapshots)
    end)

    describe("a new swatch (issue #427)", function()
        local function add(stored, late)
            local at
            LDC.addPointColorSwatch = function() at = lr.now; lr.stored = 1; return true end
            LDC.getValue = function(p)
                if p ~= "PointColors" or not at or lr.deleted then return {} end
                return { lr.now - at >= (late or 0) and stored or { SrcHue = 0, HueShift = 0 } }
            end
            LDC.deletePointColorSwatch = function() lr.deleted = true; return true end
            return helper.load('PointColors').edit({ photo_uuid = "U1", snapshot_name = "AVG 1", swatches = { param = "PointColors", action = "add", max = 8, count = 0,
                swatch = { SrcHue = 0.5231, HueShift = 0.25 }, tolerance = 0.001, loose = { SrcHue = 0.05 } } })
        end

        it("waits for its values, which can come after the swatch itself", function()
            assert.are.equal("applied", add({ SrcHue = 0.5231, HueShift = 0.25 }, 1).status)
            assert.is_nil(lr.deleted)
        end)

        it("takes a source color stored a little differently", function()
            assert.are.equal("applied", add({ SrcHue = 0.5, HueShift = 0.25 }).status)
        end)

        it("deletes it again and names what was asked and what Lightroom has, when another field differs", function()
            local r = add({ SrcHue = 0.5231, HueShift = 0.2 })
            assert.are.equal("failed", r.status)
            assert.is_truthy(r.reason:find("(HueShift 0.25, read 0.2)", 1, true))
            assert.is_true(lr.deleted)
        end)
    end)

    it("updates no swatch once another photo is active, though it was the right one when the wait began", function()
        lr.values.PointColors = { { SrcHue = 1 } }
        LDC.getSelectedPointColorSwatchIndex = function() return lr.picked end
        LDC.selectPointColorSwatch = function(at) lr.picked, lr.active = at, {}; return true end
        LDC.updateSelectedPointColorSwatch = function() lr.updated = true; return true end
        local r = helper.load('PointColors').edit({ photo_uuid = "U1", snapshot_name = "AVG pre-point-color 1", swatches = { param = "PointColors", action = "update", index = 1, swatch = { HueShift = 1 }, max = 8, count = 1 } })
        assert.are.equal("failed", r.status)
        assert.is_nil(lr.updated)
    end)

    it("keeps isForMasking true for a mask", function()
        LDC.deletePointColorSwatch = function(_, _, masking) lr.masking = masking; lr.values.local_PointColors = {}; return true end
        package.loaded.MaskSwatches.edit({ param = "local_PointColors", action = "clear" }, { {} }, function() end)
        assert.is_true(lr.masking)
    end)

    local function spot(extra)
        local p = { photo_uuid = "U1", snapshot_name = "AVG pre-spot 1", index = 1, expect = { SpotType = "heal", Opacity = 0.8, Seed = 1 } }
        for k, v in pairs(extra or {}) do p[k] = v end
        return helper.load('Spots')[p.act and "act" or "edit"](p)
    end

    it("lists the spots without opening the Remove tool", function()
        assert.are.equal(2, #helper.load('Spots').list({ photo_uuid = "U1" }).spots)
        assert.are.equal("loupe", lr.tool)
    end)

    it("changes only the named fields of the spot, then puts the tool back", function()
        local r = spot({ set = { Opacity = 0.5 } })
        assert.are.equal("applied", r.status)
        assert.are.same({ SpotType = "heal", Opacity = 0.5, Seed = 1 }, r.spots[1])
        assert.are.equal("loupe", lr.tool)
    end)

    it("deletes the spot, and with Remove open selects the spot from before again", function()
        lr.tool, lr.spot = "dust", 1
        local r = spot({ index = 2, expect = { SpotType = "clone", Seed = 2 } })
        assert.are.equal("applied", r.status)
        assert.are.equal(1, #r.spots)
        assert.are.equal("dust", lr.tool)
        assert.are.equal(1, lr.spot)
    end)

    it("moves the spot by the units asked for, and takes no second snapshot in a later step (issue #372)", function()
        local move = { call = "move", side = "left", up_down = "down", x = 3, y = 0, source = true }
        lr.spots[1] = { SpotType = "heal", Opacity = 0.8, Seed = 1, X = 9 }
        local r = spot({ act = move, expect = { SpotType = "heal", Opacity = 0.8, Seed = 1, X = 9 } })
        assert.are.equal("applied", r.status)
        assert.is_true(r.acted)
        assert.are.same({ "left down 3 0 true" }, lr.sets)
        assert.are.equal(3, r.spots[1].X)
        assert.are.equal("loupe", lr.tool)
        assert.are.equal(1, lr.snapshots)
        r = spot({ act = { call = "move", side = "left", up_down = "down", x = 4, y = 0 }, snapshot_id = "S1" })
        assert.are.equal("S1", r.snapshot.id)
        assert.are.equal(1, lr.snapshots)
        assert.are.equal("left down 4 0 false", lr.sets[2])
    end)

    it("says when a call changed nothing, and refuses one it does not know (issue #372)", function()
        local r = spot({ act = { call = "next", seconds = 1 } })
        assert.are.equal("unchanged", r.status)
        assert.is_false(r.acted)
        assert.are.equal(2, #r.spots)
        spot({ act = { call = "type", type = "clone" } })
        assert.are.same({ "next 0", "clone false" }, lr.sets)
        local _, e = spot({ act = { call = "jump" } })
        assert.are.equal("bad_request", e.code)
        _, e = helper.load('Spots').edit({ index = 1, expect = { SpotType = "heal" }, act = { call = "next" } })
        assert.are.equal("bad_request", e.code) -- never taken for a deletion
        assert.are.equal(2, #lr.spots)
    end)

    it("reselects the spot from before by its new number after a deletion", function()
        lr.spots[3] = { SpotType = "heal", Opacity = 1, Seed = 3 }
        lr.tool, lr.spot = "dust", 3
        assert.is_nil(spot().warning)
        assert.are.equal(2, lr.spot)
    end)

    it("warns when the tool from before cannot be put back", function()
        LDC.selectTool = function() end
        local r = spot({ set = { Opacity = 0.5 } })
        assert.are.equal("applied", r.status)
        assert.is_truthy(r.warning:find("not put back", 1, true))
    end)

    it("writes nothing for a spot that is not the one listed", function()
        local r = spot({ expect = { SpotType = "heal", Opacity = 0.8, Seed = 9 } })
        assert.are.equal("skipped", r.status)
        assert.are.equal(0, lr.snapshots)
        assert.are.equal(2, #lr.spots)
    end)

    it("puts the tool back after an error too", function()
        LDC.deleteSelectedSpot = function() error("no", 0) end
        assert.are.equal("failed", spot().status)
        assert.are.equal("loupe", lr.tool)
    end)

    it("needs the release that has the calls", function()
        LDC.setLensBlurBokeh, LDC.deleteSelectedSpot, LDC.addPointColorSwatch = nil, nil, nil
        local _, e = blur()
        assert.are.equal("feature_unavailable", e.code)
        _, e = spot()
        assert.are.equal("feature_unavailable", e.code)
        _, e = helper.load('PointColors').edit({ swatches = { param = "PointColors" } })
        assert.are.equal("feature_unavailable", e.code)
    end)
end)
