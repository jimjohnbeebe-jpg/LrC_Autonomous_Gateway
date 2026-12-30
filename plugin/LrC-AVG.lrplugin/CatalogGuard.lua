-- Approved catalogs (GitHub issue #354): the user may name the catalogs LrC-AVG may change, on the Plug-in Manager page
-- [stated: Jim, 2026-12-28, issue #354's comment]. With a list, Dispatch.lua refuses every command that changes something
-- while another catalog is open, before its handler runs. The path is read anew for each command. No bridge command reads
-- the list in or changes it, so the AI cannot widen it.
--
-- The list is one text in LrPrefs: catalog files (.lrcat) and folders (every catalog inside), separated by "|", which a
-- Windows path cannot hold [handle: https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions].
-- It is not in Prefs.SPECS on purpose: a setting there that is not valid falls back to its default, and this one's
-- default is "every catalog". A list that cannot be read refuses every change instead.
--
-- catalog_guard { try_list, seconds } -> state(): `try_list` is for the check only (engine\src\devtools\catalog-guard-check.ts).
-- For at most TRY_SECONDS it applies a second list on top of the user's, so it can refuse more, never less.

local LrApplication = import 'LrApplication'
local LrDate = import 'LrDate'
local LrPrefs = import 'LrPrefs'
local LrStringUtils = import 'LrStringUtils'
local LrTasks = import 'LrTasks'

local CatalogGuard = {}

CatalogGuard.KEY = "allowedCatalogs"
-- The list as it is being written on the page. It counts only once that page closes (commit); while it differs from the list,
-- every change is refused. Typed straight into the list, a blank field or "D:\\" on the way to a path would approve catalogs
-- the user never named (Greptile, PR #470).
CatalogGuard.DRAFT = "allowedCatalogsDraft"
CatalogGuard.TRY_SECONDS = 60
CatalogGuard.HOW = "The user changes this in Lightroom: File > Plug-in Manager > LrC-AVG > Approved catalogs."

-- The commands that change neither the catalog nor a file of the user's. Any command not listed here counts as a change,
-- a new one too; engine\tests\catalog-guard.test.ts holds this list to the engine's (engine\src\mcp\write-record.ts READS).
CatalogGuard.READS = {
    "hello", "ping", "get_context", "get_settings", "export_preview", "thumbnail_preview", "select_photo", "get_selection",
    "search_photos", "list_collections", "list_keywords", "get_prefs", "hud_update", "hud_deck", "probe_write_gate",
    "list_metadata_presets", "get_metadata", "list_snapshots", "list_spots", "get_develop_range", "list_presets", "get_preset",
    "get_collection", "list_folders", "keyword_synonyms", "keyword_subtree", "get_plugin_metadata", "get_catalog_info",
    "get_publish_status", "publish_info", "audit_photos", "write_status", "hold_view", "release_view", "get_active_sources", "ai_status",
    "catalog_guard", "show_photos", "set_view_filter", "get_filmstrip", "edit_in_info",
    -- Forgets the plugin's own note about a photo (Pending.lua); nothing in the catalog.
    "clear_pending_ai",
}
local reads = {}
for _, name in ipairs(CatalogGuard.READS) do reads[name] = true end

local tried = nil -- { text, till }: the check's second list

local function trim(s)
    return (s:match("^%s*(.-)%s*$"))
end

-- As compared: backslashes, no slash at the end, lower case.
local function key(path)
    return (LrStringUtils.lower((path:gsub("/", "\\"))):gsub("\\+$", ""))
end

-- The entries of a list, none for an empty text; or nil and why it cannot be read. Quotes around an entry are dropped:
-- Explorer's "Copy as path" adds them.
function CatalogGuard.parse(text)
    if text == nil then return {} end
    if type(text) ~= "string" then return nil, "the list is not text" end
    if trim(text) == "" then return {} end
    local out = {}
    for part in (text:gsub("[\r\n]", "|") .. "|"):gmatch("([^|]*)|") do
        local s = trim(trim(part):gsub('^"(.*)"$', "%1"))
        if s ~= "" then
            if not (s:match("^%a:[\\/]") or s:match("^[\\/][\\/][^\\/]")) then
                return nil, '"' .. s .. '" is not a full path (for example D:\\Photos\\Main.lrcat)'
            end
            out[#out + 1] = s
        end
    end
    if #out == 0 then return nil, "the list names no catalog" end
    return out
end

-- Whether the catalog file `path` is one of `entries`, or in a folder that is.
function CatalogGuard.covers(entries, path)
    local open = key(path)
    for _, entry in ipairs(entries) do
        local e = key(entry)
        if open == e or (e:sub(-6) ~= ".lrcat" and open:sub(1, #e + 1) == e .. "\\") then return true end
    end
    return false
end

function CatalogGuard.openPath()
    local ok, path = LrTasks.pcall(function() return LrApplication.activeCatalog():getPath() end)
    if ok and type(path) == "string" and path ~= "" then return path end
    return nil
end

-- One list against the open catalog: { limited, allowed, catalogs, problem }.
local function judge(text, path)
    local entries, why = CatalogGuard.parse(text)
    if not entries then return { limited = true, allowed = false, catalogs = {}, problem = why } end
    if #entries == 0 then return { limited = false, allowed = true, catalogs = {} } end
    if not path then return { limited = true, allowed = false, catalogs = entries, problem = "Lightroom gave no path for the open catalog" } end
    return { limited = true, allowed = CatalogGuard.covers(entries, path), catalogs = entries }
end

-- { path, limited, allowed, catalogs, problem }: the list in force and whether the open catalog may be changed.
function CatalogGuard.state()
    local path = CatalogGuard.openPath()
    local prefs = LrPrefs.prefsForPlugin()
    local state = judge(prefs[CatalogGuard.KEY], path)
    if prefs[CatalogGuard.DRAFT] ~= nil and prefs[CatalogGuard.DRAFT] ~= (prefs[CatalogGuard.KEY] or "") then
        state = { limited = true, allowed = false, catalogs = {}, problem = "it is being changed on the Plug-in Manager page and counts once that page is closed with Done" }
    end
    if tried and LrDate.currentTime() >= tried.till then tried = nil end
    if tried and state.allowed then state = judge(tried.text, path) end
    state.path = path
    return state
end

local function changes(name, payload)
    if name == "smart_preview" then return payload.action ~= "status" end
    -- lr_list_masks' live_mask_id sends only `read`; these three are what mask_controller writes (MaskControl.lua header).
    if name == "mask_controller" then return payload.curves ~= nil or payload.values ~= nil or payload.swatches ~= nil end
    return not reads[name]
end

-- Why command `name` must not run now, as an error table; nil when it may.
function CatalogGuard.refusal(name, payload)
    if not changes(name, payload) then return nil end
    local s = CatalogGuard.state()
    if s.allowed then return nil end
    local why = s.problem and ("the list of approved catalogs cannot be used: " .. s.problem)
        or ("LrC-AVG may change only " .. table.concat(s.catalogs, ", "))
    return { code = "catalog_not_allowed", recoverable = false,
        message = "Nothing was changed. The catalog open in Lightroom is " .. tostring(s.path or "unknown") .. ", and " .. why .. ". " .. CatalogGuard.HOW }
end

-- Bridge command catalog_guard.
function CatalogGuard.get(payload)
    if payload.try_list ~= nil then
        local seconds = tonumber(payload.seconds)
        if type(payload.try_list) ~= "string" or not seconds or seconds < 0 or seconds > CatalogGuard.TRY_SECONDS then
            return nil, { code = "bad_request", recoverable = false, message = "try_list must be text, and seconds 0 to " .. CatalogGuard.TRY_SECONDS }
        end
        tried = seconds > 0 and { text = payload.try_list, till = LrDate.currentTime() + seconds } or nil
    end
    return CatalogGuard.state()
end

-- For the settings page: the list with the open catalog added; unchanged when it is covered already.
function CatalogGuard.withOpen(text)
    local path = CatalogGuard.openPath()
    if not path then return text end
    local entries = CatalogGuard.parse(text)
    if entries and CatalogGuard.covers(entries, path) then return text end
    local before = type(text) == "string" and trim(text) or ""
    return before == "" and path or (before .. " | " .. path)
end

-- For the settings page: a new draft when it opens (one left by a Lightroom that stopped is dropped), and the draft made the
-- list when it closes: Lightroom calls endDialog at Done [handle: docs\reports\phase5\S8.md "Numbers", endDialog].
function CatalogGuard.draft(prefs) prefs[CatalogGuard.DRAFT] = prefs[CatalogGuard.KEY] or "" end
function CatalogGuard.commit(prefs)
    if prefs[CatalogGuard.DRAFT] == nil then return end
    prefs[CatalogGuard.KEY] = prefs[CatalogGuard.DRAFT]
    prefs[CatalogGuard.DRAFT] = nil
end

-- For the settings page: the state in one line.
function CatalogGuard.line()
    local s = CatalogGuard.state()
    if s.problem then return "No catalog can be changed: " .. s.problem .. "." end
    if not s.limited then return "No list: LrC-AVG may change any catalog." end
    return s.allowed and "The open catalog is approved." or "The open catalog is NOT approved: the AI can look, but change nothing."
end

return CatalogGuard
