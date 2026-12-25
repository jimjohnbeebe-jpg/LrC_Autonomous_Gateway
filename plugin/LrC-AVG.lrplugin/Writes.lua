-- What became of the last writes (GitHub issue #309 group 4): a command the engine sends with `keep`
-- (engine\src\bridge\client.ts) is remembered here while it runs and after, so that the engine can ask when it got no
-- answer: it stopped waiting, or the connection or the engine itself was gone. In memory only: a restarted Lightroom
-- remembers nothing, and nothing is written into the catalog. The idea is upstream's OperationStatus.lua [upstream claim:
-- Automaat/lightroom-mcp@c1cda03 plugin\LightroomMCP.lrplugin\OperationStatus.lua], written anew.
--
-- write_status { ids } -> { commands = { { id, name, state, code, write_error, refused, status } } }: those it remembers.
--   running   the handler has not come back
--   failed    it refused or raised (code)
--   answered  it answered; write_error, refused, status and code are the answer's own, if it had them. Whether they mean
--             that the photo was written, the engine decides (engine\src\mcp\write-record.ts problemOf).

local Writes = {}

-- Finished commands remembered [inference: the figure; a batch call sends at most a few hundred].
Writes.LIMIT = 1000
Writes.MAX_IDS = 200

-- On _G: state that must survive re-execution of a module body (rule 03).
_G.LrCAVG_Writes = _G.LrCAVG_Writes or { byId = {}, order = {} }
local kept = _G.LrCAVG_Writes

function Writes.begin(id, name)
    kept.byId[id] = { id = id, name = name, state = "running" }
end

-- `ok`, `result`, `err`: what Dispatch.handleLine got from the handler. Only a finished command is ever forgotten.
function Writes.finish(id, ok, result, err)
    local w = kept.byId[id]
    if not w then return end
    if not ok then
        w.state, w.code = "failed", "PLUGIN_ERROR"
    elseif result == nil then
        w.state, w.code = "failed", string.upper(tostring(type(err) == "table" and err.code or "plugin_error"))
    else
        w.state = "answered"
        for _, key in ipairs({ "write_error", "refused", "status", "code" }) do
            local v = type(result) == "table" and result[key]
            if v then w[key] = tostring(v) end
        end
    end
    kept.order[#kept.order + 1] = id
    if #kept.order > Writes.LIMIT then kept.byId[table.remove(kept.order, 1)] = nil end
end

function Writes.status(payload)
    local ids = payload.ids
    if type(ids) ~= "table" or #ids > Writes.MAX_IDS then
        return nil, { code = "bad_request", message = "ids must list at most " .. Writes.MAX_IDS .. " command ids", recoverable = false }
    end
    local commands = {}
    for _, id in ipairs(ids) do commands[#commands + 1] = kept.byId[id] end
    return { commands = commands }
end

return Writes
