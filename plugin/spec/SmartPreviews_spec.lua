-- SmartPreviews.run (issue #309): status, build and remove, refused without the original on disk, read back.
local helper = require 'spec_helper'

describe("SmartPreviews.run", function()
    local SmartPreviews, lr
    local PREVIEW = { smartPreviewPath = "D:\\p.dng", smartPreviewSize = 10 }

    before_each(function()
        lr = { raw = { fileFormat = "RAW", path = "D:\\a.NEF", smartPreviewInfo = {} }, onDisk = true, calls = {} }
        local photo = {
            getRawMetadata = function(_, key) return lr.raw[key] end,
            buildSmartPreview = function()
                lr.calls[#lr.calls + 1] = "build"
                if lr.during then lr.during() end
                if lr.works ~= false then lr.raw.smartPreviewInfo = PREVIEW end
                return "created"
            end,
            deleteSmartPreview = function()
                lr.calls[#lr.calls + 1] = "delete"
                if lr.works ~= false then lr.raw.smartPreviewInfo = {} end
                return "deleted"
            end,
        }
        import("LrApplication").activeCatalog = function() return { withReadAccessDo = function(_, f) f() end } end
        SmartPreviews = helper.load('SmartPreviews', { Photos = {
            find = function() return photo, { uuid = "U1", copy_name = "Copy 1" } end,
            available = function() return true, nil, { file_exists = lr.onDisk } end,
        } })
    end)

    local function run(action) return SmartPreviews.run({ photo_uuid = "U1", action = action, confirm = action == "remove" or nil }) end

    it("status reads and calls nothing", function()
        assert.are.same({ uuid = "U1", copy_name = "Copy 1", path = "D:\\a.NEF", before = "absent", original = "online" }, run("status"))
        lr.raw.smartPreviewInfo, lr.onDisk = nil, nil
        assert.are.same({ uuid = "U1", copy_name = "Copy 1", path = "D:\\a.NEF", before = "unknown", original = "unknown" }, run("status"))
        lr.raw.fileFormat = "VIDEO"
        assert.are.equal("unsupported_video", run("status").before)
        assert.are.same({}, lr.calls)
    end)

    it("builds a missing one, removes a present one, and does nothing when it is so already", function()
        local r = run("build")
        assert.are.equal("present", r.after)
        assert.are.equal("created", r.result)
        assert.are.equal("present", run("build").after)
        assert.are.equal("absent", run("remove").after)
        assert.are.equal("absent", run("remove").after)
        assert.are.same({ "build", "delete" }, lr.calls)
    end)

    it("answers the state read back when Lightroom says created but made none", function()
        lr.works = false
        local r = run("build")
        assert.are.equal("created", r.result)
        assert.are.equal("absent", r.after)
    end)

    it("refuses a build or a remove without the original on disk", function()
        lr.onDisk = false
        assert.are.equal("original_offline", run("build").refused)
        lr.raw.smartPreviewInfo = PREVIEW
        assert.are.equal("original_offline", run("remove").refused)
        lr.onDisk = nil
        assert.are.equal("original_unknown", run("remove").refused)
        lr.raw.smartPreviewInfo, lr.onDisk = nil, true
        assert.are.equal("status_unknown", run("remove").refused)
        lr.raw.fileFormat = "VIDEO"
        assert.are.equal("unsupported_video", run("build").refused)
        assert.are.same({}, lr.calls)
    end)

    it("refuses a second build of the same original while one runs, and frees it after", function()
        local inner
        lr.during = function() lr.during = nil; inner = run("build") end
        assert.are.equal("present", run("build").after)
        assert.are.equal("busy", inner.refused)
        lr.raw.smartPreviewInfo = {}
        assert.are.equal("present", run("build").after)
        assert.are.same({ "build", "build" }, lr.calls)
    end)

    it("needs confirm for a remove", function()
        local r, err = SmartPreviews.run({ photo_uuid = "U1", action = "remove" })
        assert.is_nil(r)
        assert.are.equal("bad_request", err.code)
    end)
end)
