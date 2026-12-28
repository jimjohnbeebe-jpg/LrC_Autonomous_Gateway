-- Locks.lua (GitHub issue #403), through Dispatch: every command that would change a locked photo is refused before its
-- handler, the engine's own put-back is not, a new copy is not locked, and an undo unlocks nothing.
local helper = require 'spec_helper'
local Json = require 'Json'

local FIELD = "editLock"

describe("Locks", function()
    local Locks, lr, gates

    local function photo(uuid, locked, copy)
        local p = { uuid = uuid, fields = { [FIELD] = locked and "locked" or nil } }
        function p.getPropertyForPlugin(_, _, id) return p.fields[id] end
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

    it("locks again what an undo unlocked, and nothing else", function()
        local a, b, c = photo("A", true), photo("B", true), photo("C", false)
        local done, err, again = Locks.keep(lr.catalog, function() a.fields[FIELD] = nil; return true end)
        assert.are.same({ true, 1 }, { done, again })
        assert.is_nil(err)
        assert.are.same({ "locked", "locked" }, { a.fields[FIELD], b.fields[FIELD] })
        assert.is_nil(c.fields[FIELD])
    end)

    it("undoes nothing when the locked photos cannot be listed", function()
        lr.catalog.findPhotosWithProperty = function() error("busy") end
        local undone = false
        local done, err = Locks.keep(lr.catalog, function() undone = true; return true end)
        assert.is_nil(done)
        assert.truthy(err:find("nothing was undone", 1, true))
        assert.is_false(undone)
    end)
end)
