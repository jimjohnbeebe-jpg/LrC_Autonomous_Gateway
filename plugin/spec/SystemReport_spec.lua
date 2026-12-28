-- SystemReport.lua (GitHub issue #382): Lightroom's own report beside status.txt, and nothing at all before 16.1.
local helper = require 'spec_helper'

describe("SystemReport.save", function()
    local dir, info, SystemReport

    before_each(function()
        dir = os.tmpname()
        os.remove(dir)
        import("LrPathUtils").child = function(root, name) return root .. "-" .. name end
        info = import("LrSystemInfo")
        info.getAll = function() return "Lightroom Classic version: 16.1\nGraphics Processor Info:" end
        SystemReport = helper.load("SystemReport")
    end)

    after_each(function() os.remove(dir .. "-system-info.txt") end)

    local function saved()
        local fh = io.open(dir .. "-system-info.txt", "r")
        if not fh then return nil end
        local text = fh:read("*a")
        fh:close()
        return text
    end

    it("saves the text as it is, and says what is in it", function()
        local lines = SystemReport.save(dir)
        assert.are.equal("Lightroom Classic version: 16.1\nGraphics Processor Info:\n", saved())
        assert.is_truthy(table.concat(lines, " "):find("system-info.txt", 1, true))
        assert.is_truthy(table.concat(lines, " "):find("read it first", 1, true))
    end)

    it("says and saves nothing when there is no report: an older Lightroom, an error, an empty text", function()
        for _, getAll in ipairs({ false, function() error("no") end, function() return "" end }) do
            info.getAll = getAll or nil
            assert.are.same({}, SystemReport.save(dir))
            assert.is_nil(saved())
        end
    end)

    it("says so when the file cannot be written", function()
        local lines = SystemReport.save(dir .. "/none/there")
        assert.is_truthy(lines[1]:find("Could not save", 1, true))
    end)
end)
