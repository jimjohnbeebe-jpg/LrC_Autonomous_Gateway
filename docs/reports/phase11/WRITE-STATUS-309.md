---
report: WRITE-STATUS-309
phase: "11"
status: pending
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-25. Observed (Jim): nothing yet, the check asks nothing."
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

Not run yet.

## Numbers

Not run yet.

## Analysis

Not run yet.

## Consequences

Not run yet.
