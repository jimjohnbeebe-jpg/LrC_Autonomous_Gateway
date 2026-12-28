-- Locks.lua (GitHub issue #403), through Dispatch: every command that would change a locked photo is refused before its
-- handler, the engine's own put-back is not, a new copy is not locked, an undo changes and unlocks no
-- locked photo, and a lock set while a command waits still counts.
local helper = require 'spec_helper'
local Json = require 'Json'

local FIELD = "editLock"

describe("Locks", function()
    local Locks, lr, gates

    local function photo(uuid, locked, copy)
        local p = { uuid = uuid, fields = { [FIELD] = locked and "locked" or nil }, settings = { v = 0 } }
        function p.getPropertyForPlugin(_, _, id) return p.fields[id] end
        function p.getDevelopSettings() return p.settings end
        function p.setPropertyForPlugin(_, _, id, value) p.fields[id] = value end
        function p.getFormattedMetadata(_, key) return key == "fileName" and uuid .. ".NEF" or copy end
        lr.photos[uuid] = p
        lr.list[#lr.list + 1] = p
        return p
    end

    before_each(function()
        _G._PLUGIN = { id = "com.lrcavg.gateway.dev" }
        gates = {}
        lr = { photos = {}, list = {} }
        lr.catalog = helper.catalog({
            findPhotoByUuid = function(_, uuid) return lr.photos[uuid] end,
            getTargetPhoto = function() return lr.selected end,
            findPhotosWithProperty = function(_, id, field)
                assert.are.same({ "com.lrcavg.gateway.dev", FIELD }, { id, field })
                local out = {}
                for _, p in ipairs(lr.list) do if p.fields[field] then out[#out + 1] = p end end
                return out
            end,
            batchGetPropertyForPlugin = function(_, photos, _, ids)
                local out = {}
                for _, p in ipairs(photos) do out[p] = { [ids[1]] = p.fields[ids[1]] } end
                return out
            end,
            withWriteAccessDo = function(_, _, fn) fn(); return "executed" end,
            withPrivateWriteAccessDo = function(_, fn, params) gates[#gates + 1] = params.timeout; fn(); return "executed" end,
        })
        import("LrApplication").activeCatalog = function() return lr.catalog end
        Locks = helper.load('Locks', { Log = helper.log(), Gate = helper.load('Gate') })
    end)
    after_each(function() _G._PLUGIN = nil end)

    -- What the dispatcher answers for `name`, and whether its handler ran.
    local function send(name, payload)
        local Dispatch = helper.load('Dispatch', { Log = helper.log(), Json = Json, Locks = Locks, Writes = {} })
        local ran, answer = false, nil
        local handlers = { [name] = function() ran = true; return { ok = true } end }
        Dispatch.handleLine({ token = "t", tokenFile = "f", handled = 0, failed = 0 }, handlers,
            function(_, _, _, body) answer = body end, Json.encode({ type = "cmd", id = "c", name = name, token = "t", payload = payload }))
        return ran, answer
    end

    it("refuses every checked command on a locked photo, however the payload names it, and lets the exempt ones through", function()
        lr.selected = photo("L", true, "Final")
        photo("A", false)
        for name in pairs(Locks.CHECKED) do
            local payload = name == "remove_photos" and { photo_uuids = { "A", "L" } } or { photo_uuid = "L", values = { local_Hue = 1 } }
            local ran, answer = send(name, payload)
            assert.is_false(ran, name)
            assert.are.equal("edit_protected", answer.code, name)
        end
        for name in pairs(Locks.EXEMPT) do assert.is_true((send(name, { photo_uuid = "L" })), name) end
        assert.is_false((send("apply_settings", { target_uuid = "L" })))
        assert.is_false((send("apply_settings", {}))) -- the selected photo
        assert.are.same({}, lr.catalog.insideGate)
    end)

    it("names the photo, its copy name and the user's steps, and never says the AI can unlock", function()
        photo("L", true, "Final")
        local _, answer = send("reset_develop", { photo_uuid = "L" })
        assert.is_false(answer.recoverable)
        for _, part in ipairs({ "L.NEF (Final) is locked", "only the user can", Locks.STEPS, "lr_create_virtual_copies" }) do
            assert.truthy(answer.message:find(part, 1, true), part)
        end
    end)

    it("lets lr_list_masks read a mask live, and refuses the same command once it writes", function()
        photo("L", true)
        assert.is_true((send("mask_controller", { target_uuid = "L", mask_id = "M", read = { "local_Hue" } })))
        for _, write in ipairs({ "curves", "values", "swatches" }) do
            assert.is_false((send("mask_controller", { target_uuid = "L", mask_id = "M", [write] = { 1 } })), write)
        end
    end)

    it("lets redo and undo through while a locked photo is selected: Locks.keep checks what they change (Greptile, PR #463)", function()
        lr.selected = photo("L", true)
        for _, name in ipairs({ "undo_last_step", "redo_last_step" }) do
            assert.is_true((send(name, { confirm = true })), name)
            assert.is_false((send(name, { confirm = true, photo_uuid = "L" })), name)
        end
    end)

    it("checks a command nobody listed", function()
        photo("L", true)
        assert.is_false((send("a_new_command", { photo_uuid = "L" })))
    end)

    it("lets a change through to a photo that is not locked, whose field is empty, says allowed, or holds a value it does not know", function()
        photo("A", false)
        for _, value in ipairs({ "allowed", "Locked", "" }) do
            lr.photos.A.fields[FIELD] = value
            assert.is_true((send("apply_settings", { photo_uuid = "A" })), value)
        end
        assert.is_true((send("apply_settings", { photo_uuid = "gone" }))) -- the handler answers unknown_photo
    end)

    it("refuses when the field cannot be read", function()
        photo("A", false).getPropertyForPlugin = function() error("no such field") end
        local ran, answer = send("apply_settings", { photo_uuid = "A" })
        assert.is_false(ran)
        assert.are.equal("lock_unreadable", answer.code)
    end)

    it("lets the engine take its own change back, with the three commands that do, and no others", function()
        photo("L", true)
        for _, name in ipairs({ "apply_settings", "apply_snapshot", "delete_snapshot" }) do
            assert.is_true((send(name, { photo_uuid = "L", put_back = true })), name)
        end
        assert.is_false((send("reset_develop", { photo_uuid = "L", put_back = true })))
        assert.is_false((send("apply_snapshot", { photo_uuid = "L", put_back = "yes" })))
    end)

    it("locks in a private write gate, which is not an Undo step, and only once", function()
        local p = photo("A", false)
        assert.are.same({ false, true }, { Locks.lock(lr.catalog, p) })
        assert.are.equal("locked", p.fields[FIELD])
        assert.are.same({ true, true }, { Locks.lock(lr.catalog, p) })
        assert.are.equal(1, #gates)
    end)

    it("takes the lock off a new copy and leaves it on its source", function()
        local source, copy = photo("L", true), photo("C", true)
        assert.are.same({ false, true }, { Locks.release(lr.catalog, source, copy) })
        assert.is_nil(copy.fields[FIELD])
        assert.are.equal("locked", source.fields[FIELD])
        copy.setPropertyForPlugin = function() end
        copy.fields[FIELD] = "locked"
        assert.is_true(Locks.release(lr.catalog, source, copy))
    end)

    it("writes nothing for a copy of a photo that is not locked", function()
        assert.is_false(Locks.release(lr.catalog, photo("A", false), photo("C", false)))
        assert.are.same({}, gates)
    end)

    -- Develop settings that an edit, an undo and a redo move about.
    local function same(a, b) return a ~= nil and b ~= nil and a.v == b.v end
    local function keep(undo, redo) return Locks.keep(lr.catalog, undo, redo or function() error("no redo expected") end, same) end

    it("locks again what an undo unlocked, and nothing else", function()
        local a, b, c = photo("A", true), photo("B", true), photo("C", false)
        local done, err, again = keep(function() a.fields[FIELD] = nil; return true end)
        assert.are.same({ true, 1 }, { done, again })
        assert.is_nil(err)
        assert.are.same({ "locked", "locked" }, { a.fields[FIELD], b.fields[FIELD] })
        assert.is_nil(c.fields[FIELD])
    end)

    it("takes an undo back that changed a locked photo, and says when that failed", function()
        local a, b = photo("A", true), photo("B", false)
        a.settings, b.settings = { v = 2 }, { v = 2 }
        local done, err = keep(function() a.settings = { v = 1 }; return true end, function() a.settings = { v = 2 } end)
        assert.is_nil(done)
        assert.are.equal("edit_protected", err.code)
        assert.truthy(err.message:find("A.NEF is locked", 1, true) and err.message:find("the undo was taken back", 1, true))
        assert.are.equal(2, a.settings.v)
        local _, bad = keep(function() a.settings = { v = 1 }; return true end, function() error("no") end)
        assert.are.equal("undo_failed", bad.code)
        assert.truthy(bad.message:find("Redo did not bring it back", 1, true))
        assert.is_true((keep(function() b.settings = { v = 1 }; return true end)))
    end)

    it("says so when the photo changes again after a redo had brought it back", function()
        local a, seen = photo("A", true), 0
        local undone, redone = false, false
        a.getDevelopSettings = function()
            if redone then seen = seen + 1 end
            local back = redone and seen == 1 -- as before for one reading only
            return { v = (back or not undone) and 2 or 1 }
        end
        local done, err = keep(function() undone = true; return true end, function() redone = true end)
        assert.is_nil(done)
        assert.are.equal("undo_failed", err.code)
    end)

    it("passes over one reading that fails after the undo, and does not redo for it", function()
        local a, reads = photo("A", true), 0
        a.getDevelopSettings = function()
            reads = reads + 1
            if reads == 2 then error("busy") end
            return { v = 0 }
        end
        assert.is_true((keep(function() return true end)))
    end)

    it("holds the locks through a redo as well, and says redo", function()
        local a = photo("A", true)
        local _, err = Locks.keep(lr.catalog, function() a.settings = { v = 1 }; return true end, function() a.settings = { v = 0 } end, same, "redo")
        assert.are.equal("edit_protected", err.code)
        assert.truthy(err.message:find("the redo was taken back", 1, true))
        a.getDevelopSettings = function() error("busy") end
        _, err = Locks.keep(lr.catalog, function() error("no redo expected") end, nil, same, "redo")
        assert.are.equal("redo_failed", err.code)
        assert.truthy(err.message:find("nothing was redone", 1, true))
    end)

    it("undoes nothing when the locked photos cannot be listed, read, or are too many", function()
        local a = photo("A", true)
        local undone = false
        local function refused(code)
            local done, err = keep(function() undone = true; return true end)
            assert.is_nil(done)
            assert.are.equal(code, err.code)
            assert.truthy(err.message:find("nothing was undone", 1, true))
            assert.is_false(undone)
        end
        a.getDevelopSettings = function() error("busy") end
        refused("undo_failed")
        Locks.UNDO_MAX = 0
        refused("edit_protected")
        lr.catalog.findPhotosWithProperty = function() error("busy") end
        refused("undo_failed")
    end)

    it("refuses a write when the photo was locked before the gate, or while the gate was awaited", function()
        local a = photo("A", false)
        local wrote = 0
        local function try(putBack) return Locks.write(lr.catalog, a, "AVG x", function() wrote = wrote + 1 end, putBack) end
        assert.are.equal("executed", (try()))
        lr.catalog.withWriteAccessDo = function(_, _, fn) a.fields[FIELD] = "locked"; fn(); return "executed" end
        local status, err = try()
        assert.is_nil(status)
        assert.are.equal("edit_protected", err.code)
        assert.are.equal("edit_protected", select(2, try()).code)
        assert.are.equal(1, wrote)
        assert.are.equal("executed", (try(true)))
        assert.are.equal(2, wrote)
    end)
end)
