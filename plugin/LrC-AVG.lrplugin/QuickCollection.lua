-- quick_collection_photos { uuids, remove } (GitHub issue #374): photos into the Quick Collection, or with remove out of it.
-- catalog:addToQuickCollection(photos) and removeFromQuickCollection(photos) are new in 16.1, need a write gate, and leave
-- the selection and the target collection alone [handle: API Reference 16.1, modules\LrCatalog.html:567, 1681, as issue #374
-- cites them]. No SDK call that says which photos are in the Quick Collection was found in the pinned names (docs\sdk\
-- sdk-16.1.json), so the answer cannot say which were there before. { sent = the photos given to Lightroom,
-- not_found, write_error, returned }; `returned`: what kind of value the call gave back, for `npm run show:check`.

local LrApplication = import 'LrApplication'
local LrTasks = import 'LrTasks'

local Gate = require 'Gate'
local Needs = require 'Needs'
local Photos = require 'Photos'

local QuickCollection = {}

QuickCollection.MAX_UUIDS = 500 -- as Transfer.MAX_UUIDS

function QuickCollection.change(payload)
    local uuids, remove = payload.uuids, payload.remove == true
    if type(uuids) ~= "table" or #uuids == 0 or #uuids > QuickCollection.MAX_UUIDS then
        return nil, { code = "bad_request", message = "uuids must list 1 to " .. QuickCollection.MAX_UUIDS .. " photos", recoverable = false }
    end
    local catalog = LrApplication.activeCatalog()
    local present, unavailable = Needs.check("The Quick Collection", "16.1", "catalog:", catalog, { "addToQuickCollection", "removeFromQuickCollection" })
    if not present then return nil, unavailable end
    local photos, sent, missing = {}, {}, {}
    for i, uuid in ipairs(uuids) do
        if i > 1 then LrTasks.yield() end -- PRD NFR-1
        local photo, d = Photos.find(catalog, uuid)
        if photo then
            photos[#photos + 1], sent[#sent + 1] = photo, uuid
        elseif d.code == "unknown_photo" then
            missing[#missing + 1] = uuid
        else
            return nil, d
        end
    end
    local writeErr, returned
    if #photos > 0 then
        local ok, raised = LrTasks.pcall(Gate.run, catalog, remove and "AVG remove from Quick Collection" or "AVG add to Quick Collection", function()
            local value
            if remove then value = catalog:removeFromQuickCollection(photos) else value = catalog:addToQuickCollection(photos) end
            returned = type(value)
        end)
        if not ok then writeErr = tostring(raised) end
    end
    return { sent = sent, not_found = missing, write_error = writeErr, returned = returned }
end

return QuickCollection
