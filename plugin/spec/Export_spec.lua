-- Transfer.exportPhoto's remove_location (issue #327): the SDK setting is always set, true unless told to keep the position, and the answer says so.
local helper = require 'spec_helper'

describe("Transfer.exportPhoto", function()
    local Transfer, settings

    before_each(function()
        settings = nil
        import("LrApplication").activeCatalog = function() return {} end
        import("LrPathUtils").child = function(a, b) return a .. "\\" .. b end
        import("LrPathUtils").getStandardFilePath = function() return "T:" end
        import("LrFileUtils").createAllDirectories = function() end
        import("LrFileUtils").files = function() local done return function() if not done then done = true return "T:\\a.jpg" end end end
        import("LrDate").currentTime = function() return 0 end
        helper.sdk.LrUUID = { generateUUID = function() return "ID" end }
        helper.sdk.LrExportSession = function(args)
            settings = args.exportSettings
            return { doExportOnCurrentTask = function() end }
        end
        Transfer = helper.load('Transfer', { Gate = {}, KeywordTree = {}, Metadata = {},
            Photos = { find = function() return {}, { uuid = "U1" } end, missing = function() end } })
    end)

    it("leaves the position out unless told to keep it, and says so", function()
        local r = Transfer.exportPhoto({ photo_uuid = "U1", format = "jpeg", remove_location = true })
        assert.is_true(settings.LR_removeLocationMetadata)
        assert.is_true(r.remove_location)
        r = Transfer.exportPhoto({ photo_uuid = "U1", format = "jpeg", remove_location = false })
        assert.is_false(settings.LR_removeLocationMetadata)
        assert.is_false(r.remove_location)
        r = Transfer.exportPhoto({ photo_uuid = "U1", format = "jpeg" })
        assert.is_true(settings.LR_removeLocationMetadata)
        assert.is_true(r.remove_location)
    end)

    it("says nothing about the position for the original file", function()
        local r = Transfer.exportPhoto({ photo_uuid = "U1", format = "original" })
        assert.is_nil(settings.LR_removeLocationMetadata)
        assert.is_nil(r.remove_location)
    end)

    it("refuses it for the original file, and exports nothing", function()
        local r, err = Transfer.exportPhoto({ photo_uuid = "U1", format = "original", remove_location = true })
        assert.is_nil(r)
        assert.are.equal("bad_request", err.code)
        assert.is_nil(settings)
    end)
end)
