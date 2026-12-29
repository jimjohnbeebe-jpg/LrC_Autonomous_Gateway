---
report: VERSION-394
phase: "11"
status: WORKED 2026-12-27; Jim: go
authored_by: "Claude Code (Opus 5.6): purpose, harness, steps, expected, 2026-12-27. Observed: from the file Jim's run saved. The verdict is Jim's."
date: 2026-12-27
---

# What this Lightroom supports, and a closed Lightroom told soon (issue #394)

## Purpose

1. Does the engine take the version from the open Lightroom, list every tool on 16.1 and call every feature available?
2. With Lightroom closed, does a call answer in about 4 s instead of 15 s?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when all four lines say OK.

## Harness

`npm run version:check` (`engine\src\devtools\version-check-cli.ts`) starts the built engine as an AI app does, over stdio, and changes nothing in Lightroom. It reads the tool list and `lr_get_catalog_info`, waits until the plugin's status file has been still for 40 s, and asks a new engine again. Results: `%TEMP%\LrC-AVG\version-check\<time>\version_check.json`.

Versions before 15.5.1 cannot be checked on Jim's PC; `engine\tests\lightroom-support.test.ts` simulates 13.1 to 16.1.

## Steps for Jim

One checklist for both checks of issue #394: [DEVELOP-WRITE-394.md](DEVELOP-WRITE-394.md) "Steps for Jim".

## Expected

| Line | Expected |
|---|---|
| Lightroom answers | Lightroom Classic 16.1 |
| Every feature of 16.1 is available | none missing |
| No tool is left out of the list | 89 of 89 |
| Closed Lightroom is told soon | under 7 s: about 4 s, plus the engine's first work |

## Observed (Jim)

Jim ran it on 2026-12-27, 12:58 to 12:59 local, on LrC 16.1 with plugin and engine 1.10.0. **WORKED: all four lines OK** [handle: `%TEMP%\LrC-AVG\version-check\2026-12-27T20-58-16-916Z\version_check.json`].

| Line | Saw |
|---|---|
| Lightroom answers | Lightroom Classic 16.1, first call 0.5 s |
| Every feature of 16.1 is available | none missing |
| No tool is left out of the list | 89 of 89; the engine was ready in 0.6 s |
| Closed Lightroom is told soon | 4.1 s, "Lightroom is closed or still starting" |

## Numbers

| What | Before | After |
|---|---|---|
| A call with Lightroom closed | 15,034 ms [handle: `logs\engine-20261227.jsonl`, `lr_get_catalog_info`, 04:26:42Z] | 4,081 ms [handle: `version_check.json` above, `closed.call_ms`] |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the proposed rule: go.

## Consequences / open questions
