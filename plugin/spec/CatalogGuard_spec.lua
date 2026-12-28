-- CatalogGuard.lua (issue #354): which catalogs the user's list covers, and that a changing command is refused elsewhere.
local helper = require 'spec_helper'

describe("CatalogGuard", function()
    local Guard, prefs, open, now

    before_each(function()
        prefs, open, now = {}, "D:\\Photos\\Main\\Main.lrcat", 100
        import("LrPrefs").prefsForPlugin = function() return prefs end
        import("LrApplication").activeCatalog = function() return { getPath = function() return open end } end
        import("LrDate").currentTime = function() return now end
        Guard = helper.load('CatalogGuard')
    end)

    it("lets every change through while there is no list", function()
        assert.is_nil(Guard.refusal("set_rating", {}))
        prefs.allowedCatalogs = "  "
        assert.is_nil(Guard.refusal("set_rating", {}))
        assert.are.same({ limited = false, allowed = true, catalogs = {}, path = open }, Guard.state())
    end)

    it("covers a catalog file or a folder above it, whatever the case, slashes and quotes", function()
        for _, list in ipairs({ "d:/photos/main/MAIN.LRCAT", '"D:\\Photos\\Main\\Main.lrcat"', "D:\\Photos", "D:\\Photos\\", "D:\\",
            "E:\\Other.lrcat | D:\\Photos\\Main", "E:\\Other.lrcat\nD:\\Photos\\Main" }) do
            prefs.allowedCatalogs = list
            assert.is_nil(Guard.refusal("set_rating", {}), list)
        end
    end)

    it("does not take a folder or a file whose name only starts the same", function()
        for _, list in ipairs({ "D:\\Pho", "D:\\Photos\\Main\\Main", "D:\\Photos\\Main\\Main-2.lrcat", "D:\\Photos\\Main.lrcat" }) do
            prefs.allowedCatalogs = list
            assert.are.equal("catalog_not_allowed", (Guard.refusal("set_rating", {}) or {}).code, list)
        end
    end)

    it("names the open catalog, the approved ones and where the list is", function()
        prefs.allowedCatalogs = "E:\\Test.lrcat | E:\\Sets"
        local err = Guard.refusal("apply_settings", {})
        assert.is_false(err.recoverable)
        for _, part in ipairs({ open, "E:\\Test.lrcat, E:\\Sets", "Plug-in Manager" }) do assert.truthy(err.message:find(part, 1, true)) end
    end)

    it("keeps the reads, and a smart preview's status, but not a command it does not know", function()
        prefs.allowedCatalogs = "E:\\Test.lrcat"
        for _, name in ipairs({ "search_photos", "get_metadata", "export_preview", "hello" }) do assert.is_nil(Guard.refusal(name, {})) end
        assert.is_nil(Guard.refusal("smart_preview", { action = "status" }))
        assert.truthy(Guard.refusal("smart_preview", { action = "build" }))
        assert.truthy(Guard.refusal("a_new_command", {}))
    end)

    it("keeps lr_list_masks' live read of a mask, and refuses the same command once it writes", function()
        prefs.allowedCatalogs = "E:\\Test.lrcat"
        assert.is_nil(Guard.refusal("mask_controller", { target_uuid = "A", mask_id = "M", read = { "local_Hue" } }))
        for _, write in ipairs({ "curves", "values", "swatches" }) do
            assert.truthy(Guard.refusal("mask_controller", { target_uuid = "A", mask_id = "M", read = {}, [write] = {} }), write)
        end
    end)

    it("refuses every change when the list or the open catalog cannot be read", function()
        for _, list in ipairs({ "Main.lrcat", "|", 7 }) do
            prefs.allowedCatalogs = list
            assert.truthy(Guard.refusal("set_rating", {}), tostring(list))
            assert.truthy(Guard.state().problem)
        end
        prefs.allowedCatalogs, open = "D:\\", nil
        assert.truthy(Guard.refusal("set_rating", {}))
    end)

    it("reads the open catalog anew for each command", function()
        prefs.allowedCatalogs = "D:\\Photos"
        assert.is_nil(Guard.refusal("set_rating", {}))
        open = "E:\\Test.lrcat"
        assert.truthy(Guard.refusal("set_rating", {}))
    end)

    it("applies the check's second list on top of the user's: it can refuse more, never less, and ends by itself", function()
        assert.is_false(Guard.get({ try_list = "E:\\Test.lrcat", seconds = 30 }).allowed)
        assert.truthy(Guard.refusal("set_rating", {}))
        now = 130
        assert.is_nil(Guard.refusal("set_rating", {}))
        prefs.allowedCatalogs = "E:\\Test.lrcat"
        assert.is_false(Guard.get({ try_list = "D:\\", seconds = 30 }).allowed)
        assert.is_false(Guard.get({ try_list = "", seconds = 30 }).allowed)
        for _, bad in ipairs({ { try_list = "D:\\", seconds = 61 }, { try_list = "D:\\" }, { try_list = 1, seconds = 1 } }) do
            local r, err = Guard.get(bad)
            assert.is_nil(r)
            assert.are.equal("bad_request", err.code)
        end
    end)

    it("adds the open catalog for the page's button, once", function()
        assert.are.equal(open, Guard.withOpen(nil))
        assert.are.equal("E:\\Test.lrcat | " .. open, Guard.withOpen("E:\\Test.lrcat"))
        assert.are.equal("D:\\Photos", Guard.withOpen("D:\\Photos"))
    end)

    it("says the state in one line for the page", function()
        assert.truthy(Guard.line():find("any catalog", 1, true))
        prefs.allowedCatalogs = "D:\\Photos"
        assert.truthy(Guard.line():find("is approved", 1, true))
        prefs.allowedCatalogs = "E:\\Test.lrcat"
        assert.truthy(Guard.line():find("NOT approved", 1, true))
        prefs.allowedCatalogs = "nonsense"
        assert.truthy(Guard.line():find("No catalog can be changed", 1, true))
    end)
end)
