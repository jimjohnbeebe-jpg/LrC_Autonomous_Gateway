-- EditIn.lua (GitHub issue #398) against stand-ins: the user's list of programs read with its mistakes named, no command that
-- changes it, and Edit in Photoshop only for a raw that is open in Develop.
local helper = require 'spec_helper'

describe("EditIn", function()
    local EditIn, prefs, photo, format, module, target, missing, opened, raises

    before_each(function()
        prefs, format, module, missing, opened, raises = {}, "RAW", "develop", nil, 0, false
        photo = { getRawMetadata = function(_, key) return key == "path" and "D:\\Shoot\\DSC_1.NEF" or format end }
        target = photo
        import("LrPrefs").prefsForPlugin = function() return prefs end
        import("LrFileUtils").exists = function(p) return p:find("Gone") == nil and "file" or false end
        import("LrPathUtils").leafName = function(p) return p:match("[^\\]+$") end
        import("LrApplicationView").getCurrentModuleName = function() return module end
        import("LrDevelopController").editInPhotoshop = function() opened = opened + 1 if raises then error("no Photoshop", 0) end end
        local catalog = helper.catalog({ getTargetPhoto = function() return target end })
        import("LrApplication").activeCatalog = function() return catalog end
        EditIn = helper.load('EditIn', { Photos = { find = function() return photo, { copy_name = "Copy 1" } end, missing = function() return missing end } })
    end)

    it("reads paths and named paths, and says why an entry is not used", function()
        local editors, invalid = EditIn.parse('"C:\\Program Files\\A = B\\Photo.exe" | DxO = D:\\DxO\\PhotoLab.EXE |  | photo=C:\\x\\Other.exe | cmd | D:\\a.bat | X = \\\\server\\a.exe | = C:\\b.exe')
        assert.are.same({ { name = "Photo", path = "C:\\Program Files\\A = B\\Photo.exe" }, { name = "DxO", path = "D:\\DxO\\PhotoLab.EXE" } }, editors)
        assert.are.same({ "photo=C:\\x\\Other.exe", "cmd", "D:\\a.bat", "X = \\\\server\\a.exe", "= C:\\b.exe" },
            { invalid[1].entry, invalid[2].entry, invalid[3].entry, invalid[4].entry, invalid[5].entry })
        assert.are.equal(5, #invalid)
        assert.are.same({}, (EditIn.parse(nil)))
        assert.are.equal(1, #select(2, EditIn.parse(7)))
    end)

    it("adds a program once", function()
        assert.are.equal("C:\\P.exe", EditIn.with("", "C:\\P.exe"))
        assert.are.equal("C:\\P.exe | D:\\Q.exe", EditIn.with("C:\\P.exe", "D:\\Q.exe"))
        assert.are.equal("X = C:\\P.exe", EditIn.with("X = C:\\P.exe", "c:\\p.EXE"))
    end)

    it("tells the engine the programs, whether they are there, and the photo's file", function()
        prefs[EditIn.KEY] = "C:\\P.exe | C:\\Gone\\Q.exe"
        local r = EditIn.info({ photo_uuid = "A" })
        assert.are.same({ true, false }, { r.editors[1].exists, r.editors[2].exists })
        assert.are.same({ path = "D:\\Shoot\\DSC_1.NEF", file_format = "RAW", filename = "DSC_1.NEF", copy_name = "Copy 1" }, r.photo)
        missing = { code = "original_missing" }
        assert.are.equal("original_missing", select(2, EditIn.info({ photo_uuid = "A" })).code)
    end)

    it("sends only a raw that is open in Develop to Photoshop", function()
        assert.are.same({ status = "sent" }, EditIn.photoshop({ photo_uuid = "A" }))
        format = "JPG"
        assert.are.equal("not_raw", select(2, EditIn.photoshop({ photo_uuid = "A" })).code)
        format, module = "DNG", "library"
        assert.are.equal("target_mismatch", select(2, EditIn.photoshop({ photo_uuid = "A" })).code)
        module, target = "develop", {}
        assert.are.equal("target_mismatch", select(2, EditIn.photoshop({ photo_uuid = "A" })).code)
        assert.are.equal(1, opened)
        target, raises = photo, true
        assert.are.equal("photoshop_failed", select(2, EditIn.photoshop({ photo_uuid = "A" })).code)
    end)

    it("fills the list from the open panel, and leaves it alone when nothing was chosen", function()
        local buttons, chosen = {}, nil
        import("LrDialogs").runOpenPanel = function() return chosen end
        import("LrTasks").startAsyncTask = function(fn) fn() end
        import("LrView").bind = function(key) return key end
        local f = setmetatable({}, { __index = function() return function(_, t) if t.action then buttons[#buttons + 1] = t end return t end end })
        EditIn.box(f, prefs)
        assert.are.equal("", prefs[EditIn.KEY])
        buttons[1].action()
        assert.are.equal("", prefs[EditIn.KEY])
        chosen = { "C:\\P.exe" }
        buttons[1].action()
        assert.are.equal("C:\\P.exe", prefs[EditIn.KEY])
        buttons[2].action()
        assert.are.equal("", prefs[EditIn.KEY])
    end)
end)
