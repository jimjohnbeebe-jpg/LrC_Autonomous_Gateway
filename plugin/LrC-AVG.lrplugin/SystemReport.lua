-- Lightroom's own Help > System Info report, saved beside status.txt by "LrC-AVG - Status" (GitHub issue #382;
-- LrSystemInfo.getAll, Lightroom Classic 16.1 [handle: docs\sdk\sdk-16.1.json "LrSystemInfo.getAll"; the kit's
-- LrSystemInfo.html:436]). A file of its own, so that sharing it is a separate choice: it can hold folder paths and plug-in
-- names [inference from the dialog it is taken from]. Its text is in Lightroom's language and is never read by code.

local LrPathUtils = import 'LrPathUtils'
local LrTasks = import 'LrTasks'

local SystemReport = {}

SystemReport.FILE = "system-info.txt"

-- The report as text, or nil: before 16.1 there is no getAll, and perhaps no LrSystemInfo to import.
local function read()
    local ok, text = LrTasks.pcall(function()
        local info = import 'LrSystemInfo'
        return type(info.getAll) == "function" and info.getAll() or nil
    end)
    if ok and type(text) == "string" and text ~= "" then return text end
    return nil
end

-- Saves the report into `dir`; the lines the Status window shows about it, none when this Lightroom gives no report.
function SystemReport.save(dir)
    local text = read()
    if not text then return {} end
    local path = LrPathUtils.child(dir, SystemReport.FILE)
    local fh, err = io.open(path, "w")
    if not fh then return { "Could not save " .. path .. ": " .. tostring(err) } end
    fh:write(text, "\n")
    fh:close()
    return {
        "Lightroom's own system report is saved apart from it, as " .. path .. ".",
        "It lists your computer, graphics card, memory, folders and plug-ins, without serial numbers. Attach it too if you want to; read it first, as GitHub issues are public.",
    }
end

return SystemReport
