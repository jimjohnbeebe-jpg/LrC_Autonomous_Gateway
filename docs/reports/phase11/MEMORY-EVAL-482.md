---
report: MEMORY-EVAL-482
phase: "11"
status: template
authored_by: "Claude (project thread \"Build photographer memory and evaluation\"): purpose, harness, pre-run findings, steps. Observed, Numbers and Verdict: empty until a run in Lightroom."
date: 2026-12-30
---

# Blind test of memory on against memory off (issue #482, step M3; harness of issue #481)

## Purpose

Does an edit that starts from the photographer's memory give photos they prefer over the same edit without it, when they do not know which is which? Step M3 of the plan for issue #482 [handle: https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/482#issuecomment-8200281289], asked for on 2026-12-30 [stated: Jim, "Please start the blind test session."].

**Go rule** (PHASES.md has none for an issue check; proposed [inference], the rule `docs\reports\phase10\LOOKS-EVAL.md` reads against): **go** when the run says `conclusive: YES` and memory on won at least 13 of 16; **no-go** when it is conclusive the other way; otherwise **not conclusive**. The verdict is Jim's.

**What a run can and cannot say.** It compares edits made by headless Claude Code, not by Claude Desktop. It tests the memory that is in the folder on the day: a memory with one learned slider tests that slider. It says nothing about the habits of step M4 (imports, exports), which change no picture. A run whose last line says that no memory-on edit started from a learned preference, with nothing told for editing, compared two equal arms and proves nothing.

**How the check asks Jim:** L / R / T in the PowerShell window, as `looks:eval` does (`docs\reports\phase10\LOOKS-EVAL.md` "Purpose").

## Harness

`npm run looks:eval -- --memory` is `looks:eval` (`docs\reports\phase10\LOOKS-EVAL.md` "Harness": selection, two virtual copies a photo, unattended edits, pairs judged blind, reveal, sign test, cleanup) with two arms that differ only in the memory:

| What | Files |
|---|---|
| The arms' `memory` field, the run file's `memory` record, the two result lines, `--memory` | `engine\src\devtools\looks-eval.ts` |
| The copy of the memory, each edit's own folder, what an edit started from | `engine\src\devtools\looks-eval-memory.ts` |
| The folder handed to the edit's engine | `engine\src\devtools\looks-eval-run.ts` `editCopy`, `clients-run.ts` `runClient` (`env`) |
| Tests (no Lightroom) | `engine\tests\looks-eval-memory.test.ts` |

- **Arm A is memory off, arm B is memory on.** Both get the same prompt and the same look: none, or `--intent <id>` (and `--tone <m>`).
- **The memory is copied once**, when the run begins, from `<Documents>\LrC-AVG\memory` (or `--memory-dir <folder>`) to `%TEMP%\LrC-AVG\looks-eval\<run>\memory-snapshot`. The run stops before it writes anything when that folder is missing, cannot be read, or holds no preference told for editing and none learned.
- **Each edit's engine reads its own folder**, `<run>\memory\<nn><P|Q>`, through `LRC_AVG_MEMORY_DIR` (`engine\src\memory\store.ts` `defaultMemoryDir`): a fresh copy of the snapshot for memory on, an empty folder for memory off. So every edit starts from the same memory, and nothing the unattended client does reaches the photographer's memory.
- **The run's edits are kept out of the photographer's record.** Each edit's engine adds the run's log folder to the shared list of log folders (`engine\src\settings\log-folders.ts`, `%USERPROFILE%\.lrc-avg\log_folders.json`), from which a later engine would take the run's edits into `digest.jsonl` as the photographer's own (Greptile, PR #496). After every edit the harness takes the folder off that list (`looks-eval-memory.ts` `keepOutOfRecord`, `KnownLogFolders.forget`), and the run says FAILED when it cannot. `lr_get_session_log` then finds such a session only by its path.
- **After each edit** the record its engine wrote into that folder (`digest.jsonl`, field `learned`) is read for the number of learned preferences the edit started from. It is kept in `run.json` and printed only with the reveal.
- **Two more lines at the reveal:** `memory on won x of n, memory off won y (ties z)` and `memory in the copy: ... learned preference(s), ... told for editing; memory-on edits that started from a learned one: x of n`.

## Pre-run findings (Claude Code)

- `npx vitest run tests/looks-eval-memory.test.ts tests/looks-eval.test.ts` in `engine\`: "Test Files 2 passed (2)", "Tests 28 passed (28)", 2026-12-30, Linux container. The tests cover the arguments, the copy and its refusals, the per-edit folders, the record read back and the result lines. They start no engine and no Lightroom.
- That an accepted edit's record is in its engine's memory folder by the time the client exits is [inference] from `engine\src\mcp\tools-memory-learned.ts` `openProposals` (it takes the ended sessions in when `lr_end_session` asks for proposals); a run shows it: the last line then has no "without a record".
- Whether the memory folder on Jim's computer holds a learned preference or one told for editing is [unverified]: the run's first lines say what it copied.
- A plain `looks:eval` run (no `--memory`) leaves its edits' engines on the photographer's own memory, as before this change [handle: `engine\src\devtools\looks-eval-memory.ts` `editMemoryDir` returns null for an arm without `memory`]. So its edits start from whatever is learned, and are recorded there as edits (and its log folder stays on the list of log folders). Not changed here; see "Consequences".

### Steps for Jim

1. Quit Claude Desktop: right-click the Claude icon in the Windows system tray > Quit. Lightroom stays open.
2. In Lightroom's Library grid, select 16 master photos that have no edit yet, of the kind your memory is about (raw photos for a preference learned from raw edits): click the first, Ctrl+click the others.
3. In PowerShell, from the repo root, run:
   ```powershell
   npm run looks:eval -- --memory
   ```
   It prints `Memory copied from ...` with what it found, then makes the copies and edits them by itself: 32 edits, each up to 20 minutes. Leave Lightroom alone until the pairs are shown.
4. For each pair that opens in your image viewer, type `L`, `R` or `T` (tie) in PowerShell, then Enter.
5. Read the result lines, then run:
   ```powershell
   npm run looks:eval -- --cleanup last
   ```
6. Tell Claude "done". Nothing to copy: the results are saved under `$env:TEMP\LrC-AVG\looks-eval\`.

### If something goes wrong

- If it says `holds nothing that reaches an edit` or `there is no memory folder`: the memory has nothing to test yet. Nothing was written. Tell Claude.
- If it stops during the edits: run `npm run looks:eval -- --resume last`.
- If it says `Judging not finished`: run `npm run looks:eval -- --judge last`.
- If it says `Arms not revealed: some edits were not accepted`: run `npm run looks:eval -- --resume last`.

## Observed (Jim)

## Numbers

| | |
|---|---|
| Run | |
| Memory in the copy (learned, told for editing) | |
| Memory-on edits that started from a learned preference | |
| Memory on won / memory off won / ties | |
| p (exact two-sided sign test, ties dropped) | |
| conclusive | |
| masters untouched | |

## Verdict

## Consequences / open questions

- Decision for Jim: should a plain `looks:eval` run also keep its edits away from the photographer's memory (each edit on a copy), so that evaluation edits are not counted as the photographer's own? Recommended: yes, in a later PR. Not done here because it changes what an accepted check does.
- Not tried in Lightroom: everything above the tests.
