-- Transfer.exportPhoto's settings (issue #351): the allow-listed export settings of a preset reach Lightroom over the
-- defaults and are listed in the answer; anything else is refused and nothing is exported.
local helper = require 'spec_helper'

describe("Transfer.exportPhoto settings", function()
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

    local function export(more)
        return Transfer.exportPhoto({ photo_uuid = "U1", format = "jpeg", settings = more })
    end

    it("passes them on over the defaults and lists them", function()
        local r = export({ LR_export_colorSpace = "AdobeRGB", LR_outputSharpeningOn = true, LR_tokens = "{{image_name}}-x",
            LR_initialSequenceNumber = 3 })
        assert.are.equal("AdobeRGB", settings.LR_export_colorSpace)
        assert.is_true(settings.LR_outputSharpeningOn)
        assert.are.equal("specificFolder", settings.LR_export_destinationType)
        assert.is_true(settings.LR_removeLocationMetadata)
        assert.are.same({ "LR_export_colorSpace", "LR_initialSequenceNumber", "LR_outputSharpeningOn", "LR_tokens" }, r.settings)
    end)

    it("lists none when none were sent", function()
        assert.is_nil(export(nil).settings)
    end)

    it("gives JPEG XL and AVIF settings of their own (issue #282)", function()
        Transfer.exportPhoto({ photo_uuid = "U1", format = "jxl", quality = 95 })
        assert.are.same({ "JXL", 0.95, false, 16 }, { settings.LR_format, settings.LR_jxl_quality, settings.LR_jxl_losslessQuality, settings.LR_export_bitDepth })
        assert.is_nil(settings.LR_jpeg_quality)
        Transfer.exportPhoto({ photo_uuid = "U1", format = "jxl", lossless = true, bit_depth = 8 })
        assert.are.same({ true, 8 }, { settings.LR_jxl_losslessQuality, settings.LR_export_bitDepth })
        Transfer.exportPhoto({ photo_uuid = "U1", format = "avif" })
        assert.are.same({ "AVIF", 0.9 }, { settings.LR_format, settings.LR_avif_quality })
        settings = nil
        local r, err = Transfer.exportPhoto({ photo_uuid = "U1", format = "avif", lossless = true })
        assert.is_nil(r)
        assert.are.equal("bad_request", err.code)
        assert.is_nil(settings)
    end)

    it("refuses a key or a value outside the list, and exports nothing", function()
        for _, bad in ipairs({
            { LR_export_destinationPathPrefix = "C:\\" }, { LR_collisionHandling = "overwrite" }, { LR_removeLocationMetadata = false },
            { LR_export_postProcessing = "revealInFinder" }, { LR_export_colorSpace = "Rec2020" }, { LR_tokens = "..\\x" },
            { LR_tokenCustomString = "a/b" }, { LR_outputSharpeningLevel = 4 }, { LR_size_maxHeight = 1.5 },
        }) do
            local r, err = export(bad)
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
            assert.is_nil(settings)
        end
    end)
end)
