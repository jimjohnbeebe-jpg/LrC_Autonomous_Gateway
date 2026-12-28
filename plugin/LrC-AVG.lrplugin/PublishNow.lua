-- lr_publish_collection's commands (GitHub issue #377): one published collection sent to its service, as the Publish
-- button does. Off until the user turns it on in the Plug-in Manager [stated: Jim, 2026-12-28, the parity plan's decision
-- on #377: off by default, a yes for each collection]; the SDK recommends that publishing by itself be opt-in [handle:
-- D:\Developer\Lightroom Classic Dev Kit 16.1\API Reference\modules\LrPublishedCollection.html:691]. No command turns it on.
--   publish_info { service_id, collection_id, location }: { allowed, service, collection, plugin_id, run }; with `location`,
--     also location_removed (what the service's settings say, absent when not known) and with_location, how many of the
--     photos waiting have a GPS position, and location_unread, of how many it could not be read; neither when no photo could be
--   publish_now { service_id, collection_id }: { status = "started" }, or publishing_off, publish_running, unknown_collection
-- `run` is this Lightroom's last publish of that collection: { state = "running", "finished" or "failed", seconds }.
-- "finished" is publishNow's doneCallback, which does not say what failed: the engine reads the status again.
--
-- publishNow runs in a task of its own, as whether it returns before the photos are sent is [unverified], and so is
-- whether a service opens a dialog. As in Publish.lua, no error text of a provider is passed on or logged. The service's
-- settings can hold sign-in details, so only the three named below are looked at, and none is sent on or logged. Their names are those
-- of an export's settings [handle: engine\src\library\export-preset-settings.ts], with and without "LR_": which of the
-- two getPublishSettings uses is [unverified].

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrPrefs = import 'LrPrefs'
local LrTasks = import 'LrTasks'

local Photos = require 'Photos'
local Prefs = require 'Prefs'
local Publish = require 'Publish'

local PublishNow = {}

-- On _G, so that a Reload Plug-in does not forget a publish under way (rule 03).
_G.LrCAVG_PublishRuns = _G.LrCAVG_PublishRuns or {}
local runs = _G.LrCAVG_PublishRuns

-- A publish whose doneCallback never came stops blocking the next one, and is no longer told of, after this long
-- [inference: the figure].
PublishNow.STALE_SECONDS = 3600

local function allowed()
    return Prefs.read(LrPrefs.prefsForPlugin()).publishing == "ask"
end

local function stale(r)
    return r.state == "running" and LrDate.currentTime() - r.started >= PublishNow.STALE_SECONDS
end

local function runOf(collectionId)
    local r = runs[collectionId]
    if not r or stale(r) then return nil end
    return { state = r.state, seconds = math.floor((r.ended or LrDate.currentTime()) - r.started) }
end

-- That limiting the metadata to the copyright takes the position out too is [inference: from what the option is called].
-- true when the service's settings take the position out of the files, false when they leave it in, nil when not known.
local function locationRemoved(service)
    local settings = Publish.read("table", function() return service:getPublishSettings() end)
    if not settings then return nil end
    local function setting(name)
        local value = settings["LR_" .. name]
        if value == nil then value = settings[name] end
        return value
    end
    local remove, metadata = setting("removeLocationMetadata"), setting("embeddedMetadataOption")
    if remove == true or metadata == "copyrightOnly" or metadata == "copyrightAndContactOnly" then return true end
    if remove == false then return false end
    return nil
end

-- How many of the waiting photos have a position, and how many did not say; nil when the photos could not be read.
local function withLocation(collection)
    local members = Publish.read("table", function() return collection:getPublishedPhotos() end)
    if not members then return nil end
    local n, unread = 0, 0
    for i, member in ipairs(members) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        if Publish.waits(member) then
            local ok, gps = LrTasks.pcall(function() return member:getPhoto():getRawMetadata("gps") end)
            if ok and gps ~= nil and Photos.position(gps) then
                n = n + 1
            elseif not ok or gps ~= nil then
                unread = unread + 1 -- an error, or a value that is no position: never taken for "none"
            end
        end
    end
    return n, unread
end

local function find(payload)
    return Publish.find(LrApplication.activeCatalog(), payload.service_id, payload.collection_id)
end

function PublishNow.info(payload)
    local collection, service = find(payload)
    if not collection then return nil, service end
    local out = {
        allowed = allowed(), run = runOf(payload.collection_id),
        service = Publish.read("string", function() return service:getName() end),
        collection = Publish.read("string", function() return collection:getName() end),
        plugin_id = Publish.read("string", function() return service:getPluginId() end),
    }
    if payload.location == true then
        out.location_removed = locationRemoved(service)
        out.with_location, out.location_unread = withLocation(collection)
    end
    return out
end

function PublishNow.start(payload)
    if not allowed() then
        return nil, { code = "publishing_off", recoverable = true, message = "Publishing is off. Nothing was published. Only the user can turn it on: File > Plug-in Manager > LrC-AVG, Publishing, \"Ask me for each collection\"" }
    end
    local collection, err = find(payload)
    if not collection then return nil, err end
    local id = payload.collection_id
    local last = runs[id]
    if last and last.state == "running" and not stale(last) then
        return nil, { code = "publish_running", recoverable = true, message = "Lightroom is still publishing this collection, started from here. Nothing was started again" }
    end
    local run = { state = "running", started = LrDate.currentTime() }
    runs[id] = run
    local function finish(state)
        if run.state ~= "running" then return end
        run.state, run.ended = state, LrDate.currentTime()
    end
    LrTasks.startAsyncTask(function()
        local ok = LrTasks.pcall(function() collection:publishNow(function() finish("finished") end) end)
        if not ok then finish("failed") end
    end)
    return { status = "started" }
end

return PublishNow
