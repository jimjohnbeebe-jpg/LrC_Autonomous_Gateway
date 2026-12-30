-- The settings page: LrC-AVG's section in File > Plug-in Manager (PRD section 6.2, AVG-006,
-- PHASE5_PLAN decision 2 and row 3). The HUD shows these values read-only while the engine sends no
-- session settings of its own (row 4, HudView.props).
--
-- Every field is bound straight to LrPrefs.prefsForPlugin(), with bind_to_object on its group box
-- and on its row: S8's group B, which saved each value as it was edited, let the running bridge
-- task see the change within 2 s and kept it across a restart; a section whose fields had no
-- bind_to_object saved nothing [handle: docs\reports\phase5\S8.md "Consequences";
-- plugin\spikes\S8.lrplugin\S8InfoProvider.lua group(), row()]. No observers and no endDialog copy
-- (S8's groups A and C), as Jim chose [stated: "Accept all (Recommended)", S8 question 6].
-- Every edit field is a text field with `immediate`, which takes a value as it is typed; without it a field takes it "when
-- the control loses focus" [handle: https://community.adobe.com/questions-675/bug-report-edit-fields-not-committed-when-losing-focus-due-to-button-click-949404,
-- the SDK as quoted there], and a 1600 typed before a click on Done was not saved [handle:
-- docs\reports\phase11\UPKEEP-406-382.md "Observed"; that the click was the reason is an inference]. The number fields
-- were numeric (`precision`, `min`, `max`) until then; as text they give no warning over a maximum, and while "1600" is
-- typed a "1" need not be refused. Prefs.lua reads a number from the text. While a value is half typed it is not valid,
-- so the default counts. The approved catalogs are typed into a draft, which counts at Done (CatalogGuard.lua DRAFT).
-- What the fields hold is checked again on every read (Prefs.lua), so a value the page lets through
-- can never reach the engine unchecked.

local LrPrefs = import 'LrPrefs'
local LrTasks = import 'LrTasks'
local LrView = import 'LrView'

local CatalogGuard = require 'CatalogGuard'
local EditIn = require 'EditIn'
local Locks = require 'Locks'
local Prefs = require 'Prefs'

local Provider = {}

local LABEL_CHARS = 30

local function row(f, prefs, label, control, note)
    local items = { bind_to_object = prefs, f:static_text { title = label, width_in_chars = LABEL_CHARS }, control }
    if note then items[#items + 1] = f:static_text { title = note } end
    return f:row(items)
end

local function text(f, key, chars)
    return f:edit_field { value = LrView.bind(key), immediate = true, width_in_chars = chars }
end

local function number(f, key, chars)
    return text(f, key, chars or 6)
end

local function specOf(key)
    for _, spec in ipairs(Prefs.SPECS) do
        if spec.key == key then return spec end
    end
    error("Prefs.SPECS has no " .. key)
end

local function range(key)
    local spec = specOf(key)
    return "(" .. spec.min .. "-" .. spec.max .. ")"
end

local function box(f, prefs, title, rows)
    local items = { title = title, bind_to_object = prefs, fill_horizontal = 1 }
    for _, r in ipairs(rows) do items[#items + 1] = r end
    return f:group_box(items)
end

local function sessionBox(f, prefs)
    return box(f, prefs, "Sessions", {
        row(f, prefs, "Mode:", f:popup_menu {
            value = LrView.bind("mode"),
            items = {
                { title = "Autonomous", value = "autonomous" },
                { title = "Approve each pass", value = "approve_each_pass" },
            },
        }),
        row(f, prefs, "Max passes per photo " .. range("maxPasses") .. ":", number(f, "maxPasses")),
        row(f, prefs, "Variant count " .. range("variantCount") .. ":", number(f, "variantCount"),
            "copies in Variants mode"),
        row(f, prefs, "Step decay per pass:", text(f, "decay", 20),
            "1 to " .. Prefs.DECAY_MAX_VALUES .. " numbers above 0 and at most 1, e.g. 1.0, 0.6, 0.4, 0.25"),
    })
end

local function guardrailBox(f, prefs)
    return box(f, prefs, "Guardrails (an intent's own limits come first)", {
        row(f, prefs, "Highlight clipping, % of pixels:", number(f, "clipHighPct"), "0-100; pixels at 253 or above"),
        row(f, prefs, "Shadow crushing, % of pixels:", number(f, "clipLowPct"), "0-100; pixels at 2 or below"),
    })
end

local function previewBox(f, prefs)
    return box(f, prefs, "Previews", {
        row(f, prefs, "Long edge, pixels " .. range("previewLongEdge") .. ":", number(f, "previewLongEdge")),
        row(f, prefs, "JPEG quality " .. range("previewQuality") .. ":", number(f, "previewQuality")),
        row(f, prefs, "Temp preview folder:", f:static_text { title = Prefs.tempPreviewDir() }, "(fixed)"),
    })
end

local function folderBox(f, prefs)
    return box(f, prefs, "Folders (blank: the default; the engine's LRC_AVG_* variable wins when set)", {
        row(f, prefs, "Intents folder:", text(f, "intentsFolder", 45)),
        f:static_text { title = "Default: LrC-AVG\\intents in your Documents folder. Variable: LRC_AVG_INTENTS_DIR." },
        row(f, prefs, "Log folder:", text(f, "logFolder", 45)),
        f:static_text { title = "Default: %LOCALAPPDATA%\\LrC-AVG\\logs. Variable: LRC_AVG_LOG_DIR (the development Claude Desktop entry sets it)." },
    })
end

-- Issue #377. The AI cannot change it: no bridge command writes a setting.
local function publishBox(f, prefs)
    return box(f, prefs, "Publish Services", {
        row(f, prefs, "Publishing:", f:popup_menu {
            value = LrView.bind("publishing"),
            items = {
                { title = "Off", value = "off" },
                { title = "Ask me for each collection", value = "ask" },
            },
        }),
        f:static_text { title = "With \"Ask me\", the AI can publish one collection at a time to its service, after your yes in the chat." },
    })
end

local function bridgeBox(f, prefs)
    return box(f, prefs, "Bridge ports (apply at the next Lightroom start)", {
        row(f, prefs, "Receive port " .. range("receivePort") .. ":", number(f, "receivePort", 7)),
        row(f, prefs, "Send port " .. range("sendPort") .. ":", number(f, "sendPort", 7)),
        f:static_text { title = "The two must differ, and " .. Prefs.LOCK_PORT .. " is the engine's own." },
    })
end

-- Approved catalogs (issue #354, CatalogGuard.lua). The button fills in the open catalog, so no path has to be typed; it
-- works in a task because getPath may yield [inference].
local function catalogBox(f, prefs)
    return box(f, prefs, "Approved catalogs (blank: LrC-AVG may change any catalog)", {
        row(f, prefs, "May change only:", text(f, CatalogGuard.DRAFT, 45)),
        f:static_text { title = "Catalog files (.lrcat) or folders, separated by |. In any other catalog the AI can look, but change nothing. A change counts when you click Done." },
        f:row {
            f:push_button { title = "Add the open catalog", action = function()
                LrTasks.startAsyncTask(function() prefs[CatalogGuard.DRAFT] = CatalogGuard.withOpen(prefs[CatalogGuard.DRAFT]) end)
            end },
            f:push_button { title = "Clear the list", action = function() prefs[CatalogGuard.DRAFT] = "" end },
        },
        f:static_text { title = "When this page opened: " .. CatalogGuard.line() },
    })
end

-- What was not valid when the page opened (Prefs.read), so a value that is not used does not pass
-- silently.
local function invalidLines(f, prefs)
    local _, invalid = Prefs.read(prefs)
    if #invalid == 0 then return f:static_text { title = "All settings were valid when this page opened." } end
    -- One static_text per line: whether a title with line breaks shows several lines is [unverified].
    local lines = { f:static_text { title = "Not valid when this page opened, so the default is used:" } }
    for _, item in ipairs(invalid) do
        lines[#lines + 1] = f:static_text { title = "  " .. item.key .. " = " .. tostring(item.value) .. ": " .. tostring(item.reason) }
    end
    return f:column(lines)
end

function Provider.sectionsForTopOfDialog(f, _propertyTable)
    local prefs = LrPrefs.prefsForPlugin()
    Prefs.migrate(prefs)
    Prefs.fillDefaults(prefs)
    Prefs.numbersAsText(prefs)
    CatalogGuard.draft(prefs)
    return {
        {
            title = "LrC-AVG settings",
            f:static_text { title = "Saved as you type. The AI's next session reads them; a session already open keeps its own." },
            f:static_text { title = "A value outside its range is not used: the default is, and this page says so when you open it again." },
            sessionBox(f, prefs),
            guardrailBox(f, prefs),
            catalogBox(f, prefs),
            previewBox(f, prefs),
            folderBox(f, prefs),
            EditIn.box(f, prefs),
            publishBox(f, prefs),
            bridgeBox(f, prefs),
            f:static_text { title = "Photos you locked against AI edits: only you can unlock them.\n" .. Locks.STEPS, width_in_chars = 70, height_in_lines = 3 },
            invalidLines(f, prefs),
        },
    }
end

function Provider.endDialog(_propertyTable, _why)
    CatalogGuard.commit(LrPrefs.prefsForPlugin())
end

return Provider
