-- The HUD's words and line slots (fix/hud-p1, repo logs\fix-hud-p1-plan.md, gitignored, "Copy deck"
-- and "Long lines"). Pure Lua with no SDK import, so it loads without Lightroom: every fixed string
-- the HUD shows is in the tables below, and wrap() is the only way a text reaches a line.
--
-- A static_text title longer than its control does not wrap: it runs off the window [stated: Jim,
-- 2026-10-03, "long lines do not wrap, the move off of the canvas"]. A title with line breaks shown
-- on several lines is [unverified] (HudView.lua header). So each text gets a fixed number of slots,
-- one static_text each, and wrap() fills them: break at spaces, split a word longer than a line only
-- between UTF-8 characters (Lua 5.1 has no utf8 library), and end the last slot with "..." when the
-- text still does not fit.
--
-- A slot's budget is MARGIN of its width_in_chars, because characters differ in width and a line of
-- capitals or digits is wider than the same count of average characters [inference]. At 85 % nothing
-- ran off the window in Lightroom 15.6, but lines left a lot of empty space at the right [handle:
-- docs\reports\phase6\hud-p1-check\check.txt, run 1, step 2]; Jim chose 95 % [stated: Jim,
-- 2026-10-03, "Raise to 95 % now"]. At 95 % nothing ran off either, but the note and the clipping
-- sentence ended in "..." (run 2; Lightroom's own cut is [inference]); kept for a later change
-- [stated: Jim, 2026-10-03, "Continue as-is, we can address in a later change request."].

local HudText = {}

HudText.MARGIN = 0.95 -- see above

-- width_in_chars of every line, and of the deltas grid's cells. The slider cell fits the longest
-- Lightroom label, "Lens Corrections (panel on/off)" (31); before and after fit the profile names
-- "Camera Monochrome" (17) and "Adobe Landscape"; the lines are as wide as the grid's row, so the
-- grid does not make the window wider than they are [inference: 37 + 20 + 20 + 8 = 85].
HudText.WIDTH = 84
HudText.CELL = { slider = 37, before = 20, after = 20, delta = 8 }

-- How many static_texts each text has (HudView.contents builds them, HudView.props fills them).
HudText.SLOTS = {
    headline = 2, feedback = 2, photo = 2, camera = 2, step = 1, selection = 2, guardrail = 2,
    settingsTitle = 1, settingsA = 1, settingsB = 1, connection = 1,
}

-- Fixed copy. "%d" and "%s" are filled with string.format; the longest values are pass 99 and the
-- label "Approve pass 99".
HudText.HEADLINE = {
    none = "No edit running. Ask the AI to edit a photo.",
    not_running = "LrC-AVG is not running: reload it in File > Plug-in Manager.",
    not_connected = "{AI} is not connected. Your edit so far stays.",
    checking = "Checking this edit with {ai}...",
    gone = "This edit is no longer open in {ai}. Your edit so far stays.",
    stopped = "{AI} stopped during the edit. Your edit so far stays.",
    putting_back = "Putting the photo back...",
    working = "{AI} is working. Nothing needed from you.",
    awaiting_pick = "Your turn: pick a copy, or tell {ai} which one.",
    approve = "Your turn: approve pass %d so {ai} can go on.",
    converged = "Your turn: {ai} thinks the edit is done.",
    target_changed = "Your turn: select the edit's photo again.",
    accepted = "Done: the edit is kept.",
    aborted = "Done: the photo is back as it was.",
    ended = "The edit has ended.",
}

-- "Step: <label>"; " (pass n of N)" follows for pass 1 and up, except on applying (whose label
-- takes "n of N" itself) and pass0.
HudText.STEP = {
    begin = "Starting", pass0 = "Setting profile, lens corrections and baseline", applying = "Applying pass",
    acquiring_preview = "Rendering a preview", metrics = "Measuring the preview",
    awaiting_claude = "{AI} is looking at the result", awaiting_pick = "Waiting for your pick",
    awaiting_approval = "Waiting for your approval", converged = "{AI} thinks the edit is done",
    target_changed = "Another photo is selected", accepted = "Accepted", aborted = "Aborted", ended = "Ended",
}

HudText.CONNECTION = {
    connected = "Connected to {ai}.",
    -- The plugin's one "name · model" place (issue #155), HudView.lua connectionLine.
    connected_model = "Connected to {ai} · %s.",
    not_connected = "Not connected to {ai}.",
    not_running = "LrC-AVG is not running in Lightroom.",
}

-- The feedback line while the AI is not connected or the edit is no longer open in it.
HudText.UNDO = "To undo it: Develop > Snapshots > %s"
HudText.UNDO_NO_SNAPSHOT = "the newest AVG pre-session snapshot"

-- The feedback line around Put back (plugin 0.13.0, HudClick.lua): the offer, the wait (the write
-- gate waits behind a Lightroom message, so the user is told to answer it), the outcome. `failed` is
-- filled with a REASON below and the snapshot's name. The headline after a done put-back is
-- HEADLINE.aborted's.
HudText.PUT_BACK = {
    offer = "Put back returns the photo to how it was before the edit.",
    running = "Putting the photo back. If Lightroom shows a message, click OK there.",
    done = "Put back: done.",
    failed = "Put back: not possible — %s; in Develop > Snapshots click '%s'.",
    -- Plugin 0.16.0 (Pending.lua, D16): no snapshot to click while Lightroom computes an AI mask.
    computing = "Put back: not yet. Lightroom is still computing an AI mask on this photo: wait, or restart Lightroom.",
    -- Issue #350 (Pending.LOCKED).
    locked = "Put back: not yet. Lightroom is running a background operation on this photo: wait, then click Put back again.",
}
HudText.PUT_BACK_REASON = {
    no_photo = "the photo is not in the catalog",
    no_snapshot = "the photo no longer has that snapshot",
    busy = "Lightroom stayed busy for %d s",
    error = "Lightroom could not apply it",
    read_back = "Lightroom could not read the photo back",
    newer = "a newer edit began",
    computing = "Lightroom is still computing an AI mask on this photo: wait, or restart Lightroom",
    locked = "Lightroom is running a background operation on this photo",
    not_in_develop = "Lightroom did not switch to Develop (press D there, then click Put back again)",
}

HudText.CLIPPING_OK = "Clipping: within limits."

-- Click lines: "<Label> sent; waiting for {ai}.", "<Label> not sent: <reason>.", and the line
-- when the AI does not answer a click. A menu item that waited adds WAITED to its reason.
HudText.CLICK = {
    sent = "%s sent; waiting for {ai}.",
    not_sent = "%s not sent: %s.",
    no_answer = "%s: no answer from {ai} within %d s; the buttons are on again.",
    waited = " (waited %d s)",
}
HudText.REASON = {
    not_connected = "{ai} is not connected",
    not_running = "LrC-AVG is not running",
    no_edit = "no edit is open",
    ended = "the edit has ended",
    no_pick = "no pick is waiting",
    no_approval = "no pass is waiting for approval",
    pending = "the %s is still waiting for {ai}",
    changed = "the edit changed before it could be sent",
    gone = "this edit is no longer open in {ai}",
    encode = "LrC-AVG could not encode it",
}

-- Issue #155: the texts above name the AI client by token, filled once at the display boundary
-- (HudView.lua put): "{ai}" becomes the client's name from the engine's update (ai_name), else
-- "the AI"; "{AI}" the same with its first letter upper-cased. The name is escaped for gsub, so a
-- "%" in it is shown, not read as a capture. A text that is not a string comes back as it was.
function HudText.ai(text, name)
    if type(text) ~= "string" then return text end
    if type(name) ~= "string" or name == "" then name = "the AI" end
    local upper = name:sub(1, 1):upper() .. name:sub(2)
    local out = text:gsub("{ai}", (name:gsub("%%", "%%%%")))
    out = out:gsub("{AI}", (upper:gsub("%%", "%%%%")))
    return out
end

function HudText.notSent(label, reason)
    return string.format(HudText.CLICK.not_sent, label, reason)
end

-- The characters a slot of `width` chars holds.
function HudText.budget(width)
    return math.floor(width * HudText.MARGIN)
end

-- UTF-8 characters in s: every byte that is not a continuation byte (0x80-0xBF).
local function chars(s)
    local n = 0
    for i = 1, #s do
        local b = s:byte(i)
        if b < 128 or b >= 192 then n = n + 1 end
    end
    return n
end
HudText.chars = chars

-- The byte where the first n characters of s end, so s:sub(1, cut) never ends inside a character.
local function cutAt(s, n)
    local count = 0
    for i = 1, #s do
        local b = s:byte(i)
        if b < 128 or b >= 192 then
            if count == n then return i - 1 end
            count = count + 1
        end
    end
    return #s
end

local function trimEnd(s)
    return (s:gsub("%s+$", ""))
end

-- Every line of text at `budget` characters, however many.
local function allLines(text, budget)
    local out, line = {}, ""
    for word in text:gmatch("%S+") do
        local sep = (line == "") and "" or " "
        if chars(line) + #sep + chars(word) <= budget then
            line = line .. sep .. word
        elseif chars(word) <= budget then
            out[#out + 1] = line
            line = word
        else
            -- Longer than a line: fill this line with its first characters, then whole lines.
            local rest = line .. sep .. word
            while chars(rest) > budget do
                local cut = cutAt(rest, budget)
                out[#out + 1] = trimEnd(rest:sub(1, cut))
                rest = (rest:sub(cut + 1):gsub("^%s+", ""))
            end
            line = rest
        end
    end
    if line ~= "" then out[#out + 1] = line end
    return out
end

-- `text` (nil counts as "") in exactly `slots` lines of at most `budget` characters (at least 4),
-- "" for each unused slot; when it does not fit, the last line ends with "...".
function HudText.wrap(text, slots, budget)
    local all = allLines(tostring(text or ""), budget)
    local out = {}
    for i = 1, slots do out[i] = all[i] or "" end
    if #all > slots then
        local last = out[slots]
        if chars(last) > budget - 3 then last = trimEnd(last:sub(1, cutAt(last, budget - 3))) end
        out[slots] = last .. "..."
    end
    return out
end

return HudText
