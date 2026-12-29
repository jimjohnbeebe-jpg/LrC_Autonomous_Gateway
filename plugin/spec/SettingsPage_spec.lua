-- The settings page (PluginInfoProvider.lua) against stand-ins for LrView: every edit field takes its value as it is
-- typed, and Prefs.lua reads the text it leaves (GitHub issue #406, Jim's run of 2026-12-28).
local helper = require 'spec_helper'

describe("the settings page", function()
    local Prefs, Guard, Provider, prefs, fields, buttons

    before_each(function()
        import("LrPathUtils").child = function(a, b) return a .. "\\" .. b end
        import("LrPathUtils").getStandardFilePath = function() return "C:\\Temp" end
        import("LrView").bind = function(key) return { key = key } end
        prefs, fields, buttons = { allowedCatalogs = "D:\\Main.lrcat" }, {}, {}
        import("LrPrefs").prefsForPlugin = function() return prefs end
        Prefs = helper.load("Prefs")
        import("LrApplication").activeCatalog = function() return { getPath = function() return "D:\\Main.lrcat" end } end
        import("LrDate").currentTime = function() return 0 end
        import("LrTasks").startAsyncTask = function(fn) fn() end
        Guard = helper.load("CatalogGuard")
        Provider = helper.load("PluginInfoProvider", {
            Locks = { STEPS = "" },
        })
        local f = setmetatable({}, { __index = function(_, kind)
            return function(_, args)
                if kind == "edit_field" then fields[args.value.key] = args end
                if kind == "push_button" then buttons[args.title] = args.action end
                return args
            end
        end })
        prefs.previewLongEdge = 1000 -- a number, as an earlier plugin stored it
        Provider.sectionsForTopOfDialog(f)
    end)
    after_each(function()
        import("LrPrefs").prefsForPlugin = function() return {} end
        package.loaded.CatalogGuard, package.loaded.Locks = nil, nil
    end)

    it("has text fields that take a value as it is typed, for every setting that is not a choice", function()
        for _, spec in ipairs(Prefs.SPECS) do
            if spec.kind ~= "choice" then assert.is_true(fields[spec.key].immediate) end
        end
        assert.is_true(fields.allowedCatalogsDraft.immediate)
        assert.is_nil(fields.allowedCatalogs)
        for _, field in pairs(fields) do assert.is_nil(field.precision) end
    end)

    it("lets nothing be changed while the approved catalogs are being typed, and takes the list at Done", function()
        assert.is_true(Guard.state().allowed)
        for _, typed in ipairs({ "", "D:\\", "E:\\Other.lrcat" }) do
            prefs.allowedCatalogsDraft = typed
            assert.is_false(Guard.state().allowed, typed)
            assert.truthy(Guard.refusal("set_rating", {}).message:find("Done", 1, true))
        end
        assert.are.equal("D:\\Main.lrcat", prefs.allowedCatalogs)
        buttons["Add the open catalog"]()
        Provider.endDialog()
        assert.are.equal("E:\\Other.lrcat | D:\\Main.lrcat", prefs.allowedCatalogs)
        assert.is_nil(prefs.allowedCatalogsDraft)
        assert.is_true(Guard.state().allowed)
        Provider.endDialog() -- called again, it changes nothing
        assert.are.equal("E:\\Other.lrcat | D:\\Main.lrcat", prefs.allowedCatalogs)
    end)

    it("shows stored numbers as text, and reads typed ones as numbers", function()
        assert.are.equal("1000", prefs.previewLongEdge)
        prefs.previewLongEdge = "1600"
        local values, invalid = Prefs.read()
        assert.are.equal(1600, values.previewLongEdge)
        assert.are.equal(0.5, values.clipHighPct)
        assert.are.same({}, invalid)
    end)

    it("uses the default while a number is half typed, and says so", function()
        prefs.previewLongEdge = "16"
        local values, invalid = Prefs.read()
        assert.are.equal(1600, values.previewLongEdge)
        assert.are.equal("previewLongEdge", invalid[1].key)
    end)
end)
