-- smart_preview { photo_uuid, action, confirm } (GitHub issue #309): one photo's Smart Preview, action "status", "build"
-- or "remove" (confirm = true). Upstream's build_smart_previews and remove_smart_previews [upstream claim:
-- Automaat/lightroom-mcp@c1cda03 plugin\LightroomMCP.lrplugin\HandlerSmartPreviews.lua], rewritten.
--   before, after  "present", "absent", "unknown" or "unsupported_video", from getRawMetadata("smartPreviewInfo"):
--                  "If no smart preview exists, the table is empty", else smartPreviewPath and smartPreviewSize [handle:
--                  API Reference\modules\LrPhoto.html getRawMetadata]. No `after` for "status" or a refusal.
--   original       "online", "offline" or "unknown": LrFileUtils.exists on the photo's path (Photos.available).
--   refused        why nothing was tried: "unsupported_video", "original_offline", "original_unknown",
--                  "status_unknown" (remove only) or "busy".
--   result, detail what Lightroom answered; write_error what it raised. The read-back decides, not these.
-- photo:buildSmartPreview() answers 'created', 'existed' or 'failed'; photo:deleteSmartPreview() 'deleted' or 'failed'
-- with a second string, and "is a blocking call"; the page names no write gate for either, and upstream uses none
-- [handle: LrPhoto.html buildSmartPreview, deleteSmartPreview; upstream claim: HandlerSmartPreviews.lua:46-64].
-- A remove needs the original on disk: without it the Smart Preview is the only copy Lightroom can edit
-- [handle: LrPhoto.html getRawMetadata fileSize, "if the file is offline, but there is a smart preview"; inference].
-- Virtual copies share their original's Smart Preview, and overlapping builds of one original can fail [upstream claim:
-- HandlerSmartPreviews.lua:67-68]: the engine sends one command at a time, and a photo whose original an earlier
-- command, one the engine stopped waiting for, still works on is refused as "busy".

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Photos = require 'Photos'

local SmartPreviews = {}

-- How long the read-back waits for smartPreviewInfo to follow [inference: the figure].
local READ_BACK_TRIES, POLL_SECONDS = 50, 0.1

local working = {} -- original's path -> true

local function fail(code, message, recoverable)
    return nil, { code = code, message = message, recoverable = recoverable == true }
end

-- The state a photo's fileFormat and smartPreviewInfo tell (Audit.lua too).
function SmartPreviews.state(format, info)
    if format == "VIDEO" then return "unsupported_video" end
    if type(info) ~= "table" then return "unknown" end
    if next(info) == nil then return "absent" end
    if type(info.smartPreviewPath) == "string" and info.smartPreviewPath ~= "" then return "present" end
    return "unknown"
end

-- The Smart Preview's state and the original's path.
local function stateOf(catalog, photo)
    local format, ok, info, path
    catalog:withReadAccessDo(function()
        local function raw(key) return LrTasks.pcall(photo.getRawMetadata, photo, key) end
        local okFormat, okPath
        okFormat, format = raw("fileFormat")
        if not okFormat then format = nil end
        okPath, path = raw("path")
        if not okPath then path = nil end
        ok, info = raw("smartPreviewInfo")
    end)
    return SmartPreviews.state(format, ok and info or nil), path
end

local function originalOf(catalog, photo)
    local _, _, signals = Photos.available(catalog, photo)
    if signals.file_exists == nil then return "unknown" end
    return signals.file_exists and "online" or "offline"
end

-- Why `action` is not tried, or nil.
local function refusal(action, before, original, path)
    if before == "unsupported_video" then return "unsupported_video" end
    if action == "remove" and before == "unknown" then return "status_unknown" end
    if original ~= "online" then return "original_" .. original end
    if path and working[path] then return "busy" end
    return nil
end

function SmartPreviews.run(payload)
    local action = payload.action
    if action ~= "status" and action ~= "build" and action ~= "remove" then return fail("bad_request", "action must be status, build or remove") end
    if action == "remove" and payload.confirm ~= true then return fail("bad_request", "remove needs confirm: true") end
    local catalog = LrApplication.activeCatalog()
    local photo, d = Photos.find(catalog, payload.photo_uuid)
    if not photo then return nil, d end
    local before, path = stateOf(catalog, photo)
    local out = { uuid = d.uuid, filename = d.filename, copy_name = d.copy_name, path = path, before = before, original = originalOf(catalog, photo) }
    if action == "status" then return out end
    local wanted = action == "build" and "present" or "absent"
    if before == wanted then
        out.after = before
        return out
    end
    out.refused = refusal(action, before, out.original, path)
    if out.refused then return out end

    local key = path or d.uuid
    working[key] = true
    local ok, result, detail = LrTasks.pcall(function()
        if action == "build" then return photo:buildSmartPreview() end
        return photo:deleteSmartPreview()
    end)
    working[key] = nil
    if ok then out.result, out.detail = result and tostring(result), detail and tostring(detail) else out.write_error = tostring(result) end
    out.after = stateOf(catalog, photo)
    for _ = 1, READ_BACK_TRIES do
        if out.after == wanted or result == "failed" then break end
        LrTasks.sleep(POLL_SECONDS)
        out.after = stateOf(catalog, photo)
    end
    return out
end

return SmartPreviews
