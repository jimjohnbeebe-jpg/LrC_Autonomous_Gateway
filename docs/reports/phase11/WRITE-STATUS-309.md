---
report: WRITE-STATUS-309
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, runs 1 and 2, 2026-12-25. Observed (Jim): nothing, the check asks nothing."
date: 2026-12-25
---

# Status of an interrupted batch (issue #309 group 4)

## Purpose

`lr_get_write_status`, chosen by Jim over saved receipts [stated: Jim, 2026-12-25, decision D2, "A: status tool"]. It covers `get_operation_status` and, by another route, `resume_operation` of Automaat/lightroom-mcp `c1cda03`. The question: when a batch is cut off while Lightroom works, does the tool say the truth about every photo, so that the rest can be done without doing anything twice?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when both steps are as expected. **No-go** when a photo Lightroom had not finished is told as done, or a photo already done as not started.

## Harness

Two steps of `npm run audit:check` (`engine\src\devtools\write-status-check.ts`), after those of [AUDIT-309.md](AUDIT-309.md), on the same photos of the check's own:

1. A rating on two photos: the tool must tell a finished call with both done.
2. Smart Previews of three photos. 50 ms after the second command (a raw) is sent, the check drops the connection and connects again. After 15 s the tool must tell: stopped; the first done; the second to check, with Lightroom saying that it finished it; the third not started. What Lightroom then reports for the three photos must agree. Then the call is repeated with only the photo not started.

The journal of the check is its own file in its results folder, not the user's.

## Pre-run findings (Claude Code)

- Tested without Lightroom: a finished call, a refusal, a lost connection, a call still running, an engine that ended half way, a line cut off in the file, Lightroom not reachable, Lightroom restarted, and that this check fails when the plugin remembers nothing [handle: `engine\tests\write-status.test.ts`, `write-status-check.test.ts`, `plugin\spec\Writes_spec.lua`, 2026-12-25].
- That Lightroom goes on with a command after the connection is lost is [unverified]: step 2 is the first test of it.
- If the raw's Smart Preview takes under 50 ms, the cut comes too late and step 2 fails with "the batch stopped"; that would be the check's fault, not the tool's [inference].
- Not covered: an engine that is killed (the file is read back in the tests only), and a Lightroom that is restarted.

## Steps for Jim

The steps of [AUDIT-309.md](AUDIT-309.md): one run covers both reports.

## Observed (Jim)

Runs 1 and 2 of [AUDIT-309.md](AUDIT-309.md), 2026-12-25, build 09bfa4b, by Claude Code, not by Jim.

### Run 1: neither step reached; an interruption nobody planned

Lightroom's question "Enable address lookup?" held `set_gps` until the connection was dropped. The tool, asked without a connection, put that photo under `check` ("No answer to set_gps is known: Lightroom may or may not have done it") and said that Lightroom could not be asked [handle: AUDIT-309\run1\audit_check.json, step "tells a finished batch", `s`]. The step itself failed only because its rating could not be sent.

### Run 2: both steps YES

- A finished rating of two photos: `finished`, both done.
- Three Smart Previews, the connection cut 50 ms after the second was sent: `stopped`; the first done; the second to check, "Lightroom did smart_preview, but the call stopped at this photo and may have had more to do for it."; the third not started. Lightroom then reported present, present, absent. Called again with only the third, it was built [handle: AUDIT-309\run2\audit_check.json].

## Numbers

| Field | Value | Source |
|---|---|---|
| Steps YES | 2 of 2 | run 2, `lines` |
| Photos told rightly | 5 of 5 | run 2, both steps |
| Time of the answer, with asking Lightroom | about 5 ms between its command and the next | `%TEMP%\LrC-AVG\bridge.log`, 09:40:37.863 and .868 |

## Analysis

- Lightroom goes on with a command after the connection is lost, and the plugin remembers how it ended: seen for a Smart Preview.
- A photo Lightroom had finished is still told as `check`, not `done`, because a tool may send more than one command for a photo. That is on the safe side of the go rule.

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Suggested by Claude Code: **go**. By the go rule, both steps are as expected. The verdict is Jim's.

## Consequences / open questions

- An engine that is killed, and a Lightroom that is restarted after an interruption, were tested without Lightroom only.
- The README and the tool's own text no longer say "not yet tried in Lightroom".
