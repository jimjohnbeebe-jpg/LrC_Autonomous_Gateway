-- Bridge command dispatch (ARCHITECTURE section 3): the table of command handlers, and one line
-- from the engine decoded, its token checked (C-8) and its handler run. Moved out of Bridge.lua in
-- PHASE4_PLAN row 6; Bridge.lua owns the sockets and the counters in its state `S`. Against a fake
-- Lightroom, main's bridge and this one sent the same replies and wrote the same log for the same
-- commands [handle: docs\reports\phase4\variants-plugin-smoke\smoke.txt "== Bridge"].
--
-- Handlers return a result table, or nil plus an error table { code, message, recoverable }
-- (PRD NFR-7). engine\tests\lua-plugin.test.ts checks that HANDLERS names exactly the commands in
-- engine\src\bridge\protocol.ts COMMANDS.

local LrTasks = import 'LrTasks'

local AiStatus = require 'AiStatus'
local Audit = require 'Audit'
local BatchProbe = require 'BatchProbe'
local Catalog = require 'Catalog'
local CatalogGuard = require 'CatalogGuard'
local CatalogInfo = require 'CatalogInfo'
local CollectionEdit = require 'CollectionEdit'
local CollectionTree = require 'CollectionTree'
local Copies = require 'Copies'
local Denoise = require 'Denoise'
local Develop = require 'Develop'
local DevelopRange = require 'DevelopRange'
local DevelopSession = require 'DevelopSession'
local DevelopTools = require 'DevelopTools'
local EditIn = require 'EditIn'
local Enhance = require 'Enhance'
local EnhanceProbe = require 'EnhanceProbe'
local ParityProbe = require 'ParityProbe'
local Folders = require 'Folders'
local Gps = require 'Gps'
local Hud = require 'Hud'
local Import = require 'Import'
local Json = require 'Json'
local KeywordEdit = require 'KeywordEdit'
local KeywordMove = require 'KeywordMove'
local LensBlur = require 'LensBlur'
local Library = require 'Library'
local Locks = require 'Locks'
local Log = require 'Log'
local Marks = require 'Marks'
local MarksUndo = require 'MarksUndo'
local MaskClean = require 'MaskClean'
local MaskControl = require 'MaskControl'
local Masks = require 'Masks'
local Metadata = require 'Metadata'
local MetadataPresets = require 'MetadataPresets'
local Pending = require 'Pending'
local PointColors = require 'PointColors'
local PluginMetadata = require 'PluginMetadata'
local Prefs = require 'Prefs'
local Presets = require 'Presets'
local QuickCollection = require 'QuickCollection'
local Preview = require 'Preview'
local Publish = require 'Publish'
local PublishNow = require 'PublishNow'
local Reflection = require 'Reflection'
local Remove = require 'Remove'
local Rotate = require 'Rotate'
local ShowPhotos = require 'ShowPhotos'
local SmartPreviews = require 'SmartPreviews'
local Snapshots = require 'Snapshots'
local Sources = require 'Sources'
local People = require 'People'
local Spots = require 'Spots'
local Transfer = require 'Transfer'
local Upright = require 'Upright'
local ViewFilter = require 'ViewFilter'
local Writes = require 'Writes'

local Dispatch = {}

-- `hello` answers with the bridge's ports, so Bridge.lua passes it in.
function Dispatch.handlers(hello)
    local HANDLERS = {
        hello = function(payload) Develop.watchLoads(payload.load_watch); return hello() end,
        ping = function(payload) return { pong = true, nonce = payload.nonce } end,
        get_context = Develop.getContext,
        get_settings = Develop.getSettings,
        apply_settings = Develop.applySettings,
        apply_settings_ai = Develop.applySettingsAi,
        create_snapshot = Develop.createSnapshot,
        apply_snapshot = Snapshots.apply,
        export_preview = Preview.exportPreview,
        thumbnail_preview = Preview.thumbnailPreview,
        create_virtual_copies = Catalog.createVirtualCopies,
        select_photo = DevelopSession.selectPhoto,
        get_selection = Catalog.getSelection,
        get_active_sources = Sources.active,
        show_photos = ShowPhotos.show,
        quick_collection_photos = QuickCollection.change,
        set_view_filter = ViewFilter.set,
        get_filmstrip = ViewFilter.filmstrip,
        hold_view = DevelopSession.holdView,
        release_view = DevelopSession.releaseView,
        search_photos = Library.searchPhotos,
        list_collections = Library.listCollections,
        list_keywords = Library.listKeywords,
        set_rating = Library.setRating,
        set_keywords = Library.setKeywords,
        replace_keywords = Library.replaceKeywords,
        set_gps = Gps.set,
        set_flag = Metadata.setFlag,
        set_iptc = Metadata.setIptc,
        get_metadata = Metadata.getMetadata,
        create_collection = Transfer.createCollection,
        collection_photos = Transfer.collectionPhotos,
        export_photo = Transfer.exportPhoto,
        import_photo = Import.photo,
        edit_in_info = EditIn.info,
        edit_in_photoshop = EditIn.photoshop,
        get_prefs = Prefs.getPrefs,
        hud_update = Hud.update,
        hud_deck = Hud.deck,
        update_ai_settings = Masks.updateAISettings,
        create_ai_mask_dc = Masks.createAiMaskDc,
        probe_write_gate = Masks.probeWriteGate,
        clear_pending_ai = Pending.clearPhoto,
        batch_probe = BatchProbe.run,
        enhance_probe = EnhanceProbe.run,
        parity_probe = ParityProbe.run,
        ai_status = AiStatus.read,
        delete_empty_masks = MaskClean.deleteEmptyMasks,
        mask_controller = MaskControl.run,
        apply_denoise = Denoise.apply,
        apply_auto = DevelopTools.applyAuto,
        reset_develop = DevelopTools.reset,
        set_process_version = DevelopTools.setProcessVersion,
        set_develop_settings = DevelopTools.setSettings,
        set_approved_settings = DevelopTools.setApproved,
        set_lens_blur = LensBlur.set,
        set_enhance = Enhance.set,
        set_reflection_removal = Reflection.set,
        edit_point_colors = PointColors.edit,
        list_spots = Spots.list,
        edit_spot = Spots.edit,
        remove_people = People.remove,
        act_on_spot = Spots.act,
        undo_last_step = DevelopTools.undoLastStep,
        redo_last_step = DevelopTools.redoLastStep,
        get_develop_range = DevelopRange.get,
        set_upright_guides = Upright.setGuides,
        remove_photos = Remove.photos,
        list_snapshots = Snapshots.list,
        delete_snapshot = Snapshots.delete,
        copy_photo = Copies.copyPhoto,
        list_presets = Presets.list,
        get_preset = Presets.get,
        apply_preset = Presets.apply,
        create_checkpoint = Presets.createCheckpoint,
        set_color_label = Metadata.setColorLabel,
        fill_mark = Marks.fill,
        mark_unmarked = Marks.unmarked,
        undo_marks = MarksUndo.run,
        list_metadata_presets = MetadataPresets.list,
        apply_metadata_preset = MetadataPresets.apply,
        create_metadata_preset = MetadataPresets.create,
        keyword_synonyms = KeywordEdit.synonyms,
        set_keyword_synonyms = KeywordEdit.setSynonyms,
        create_smart_collection = CollectionEdit.createSmart,
        delete_collection = CollectionEdit.delete,
        get_collection = CollectionEdit.get,
        edit_collection = CollectionTree.edit,
        delete_collection_set = CollectionTree.deleteSet,
        list_folders = Folders.list,
        rename_keyword = KeywordEdit.rename,
        keyword_subtree = KeywordEdit.subtree,
        edit_keyword = KeywordMove.edit,
        set_plugin_metadata = PluginMetadata.set,
        get_plugin_metadata = PluginMetadata.get,
        lock_photo = PluginMetadata.lock,
        rotate_photo = Rotate.photo,
        smart_preview = SmartPreviews.run,
        get_catalog_info = CatalogInfo.get,
        catalog_guard = CatalogGuard.get,
        get_publish_status = Publish.status,
        publish_info = PublishNow.info,
        publish_now = PublishNow.start,
        audit_photos = Audit.photos,
        write_status = Writes.status,
    }
    return HANDLERS
end

-- A line that is not a command envelope: counted, logged, and answered when it carries an id.
local function refuseMalformed(S, respond, line, okDecode, msg)
    S.malformed = S.malformed + 1
    Log.warn("bridge: ignored a line that is not a command (" .. #line .. " bytes)" ..
        (okDecode and "" or ": " .. tostring(msg)))
    local id = (okDecode and type(msg) == "table" and type(msg.id) == "string" and msg.id)
        or line:match('"id"%s*:%s*"([^"]+)"')
    if id then
        respond(id, "?", false, { code = "bad_request", message = "not a valid command envelope", recoverable = false })
    end
end

-- Runs in its own task, one per line. `S` holds the token, the token file's path and the counters;
-- `respond(id, name, ok, body)` sends the response.
function Dispatch.handleLine(S, handlers, respond, line)
    local okDecode, msg = pcall(Json.decode, line) -- plain pcall: pure Lua, no yield
    if not okDecode or type(msg) ~= "table" or msg.type ~= "cmd" or type(msg.id) ~= "string"
        or type(msg.name) ~= "string" then
        refuseMalformed(S, respond, line, okDecode, msg)
        return
    end
    if S.token == nil or msg.token ~= S.token then
        S.unauthorized = S.unauthorized + 1
        Log.warn("bridge: refused " .. msg.name .. " " .. msg.id .. " (missing or wrong token)")
        respond(msg.id, msg.name, false, { code = "unauthorized", recoverable = true,
            message = "missing or wrong bridge token; the engine reads it from " .. S.tokenFile })
        return
    end
    local handler = handlers[msg.name]
    if not handler then
        S.failed = S.failed + 1
        respond(msg.id, msg.name, false, { code = "unknown_command", message = "unknown command " .. msg.name, recoverable = false })
        return
    end
    if msg.name ~= "ping" then Log.info("bridge: " .. msg.name .. " " .. msg.id) end
    local payload = type(msg.payload) == "table" and msg.payload or {}
    -- Approved catalogs (issue #354): a change to any other catalog stops here, before its handler.
    local notHere = CatalogGuard.refusal(msg.name, payload)
    if notHere then
        S.failed = S.failed + 1
        Log.warn("bridge: refused " .. msg.name .. ": " .. notHere.message)
        respond(msg.id, msg.name, false, notHere)
        return
    end
    -- LrTasks.pcall, not xpcall [upstream claim: PluginInfoProvider.lua:272-275].
    if msg.keep then Writes.begin(msg.id, msg.name) end
    -- A locked photo is refused here, before the handler, whatever the command (issue #403, Locks.lua).
    local okRun, result, handlerErr = LrTasks.pcall(function()
        local refused = Locks.refusal(msg.name, payload)
        if refused then return nil, refused end
        return handler(payload)
    end)
    if msg.keep then Writes.finish(msg.id, okRun, result, handlerErr) end
    if not okRun then
        S.failed = S.failed + 1
        Log.error("bridge: " .. msg.name .. " raised: " .. tostring(result))
        respond(msg.id, msg.name, false, { code = "plugin_error", message = tostring(result), recoverable = false })
    elseif result == nil then
        S.failed = S.failed + 1
        local e = handlerErr or { code = "plugin_error", message = "no result", recoverable = false }
        Log.warn("bridge: " .. msg.name .. " failed: " .. tostring(e.code) .. " " .. tostring(e.message))
        respond(msg.id, msg.name, false, e)
    else
        S.handled = S.handled + 1
        respond(msg.id, msg.name, true, result)
    end
end

return Dispatch
