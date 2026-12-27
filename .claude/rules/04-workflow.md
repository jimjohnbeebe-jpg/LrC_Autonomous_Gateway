# 04 — Workflow

Source: `C:\Users\jimbe\Documents\Obsidian Vault\Projects\LrC_Autonomous_Gateway\PHASES.md`, `C:\Users\jimbe\Documents\Obsidian Vault\Projects\LrC_Autonomous_Gateway\CLAUDE_CODE_LAUNCH.md`, `C:\Users\jimbe\Documents\Obsidian Vault\Projects\LrC_Autonomous_Gateway\LrC_AVG_STATE.md`; PR + review rule decided by Jim 2026-09-23 (Phase 0b directive); reviewer switched from Greptile to CodeRabbit by Jim 2026-10-03 [stated: "switch the reviewer for the remainder of this phase to CodeRabbit from Greptile … I will switch back when needed"]; switched back to Greptile by Jim 2026-10-04 [stated: PR #73, "I am going to switch back to Greptile, I am tired of Coderabbit already!"].

Repo: https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway (public). `main` is branch-protected: PRs required, no force pushes, no deletions. GitHub requires 0 approvals because Jim works alone; **the reviewer triage is the gate, and this rule enforces it, not GitHub**. GitHub does enforce one status check: `arch-check` (`.github\workflows\arch.yml`, `npm run arch:check`), required on `main` since 2026-10-12, not strict [stated: Jim, 2026-10-12, "add arch-check to the gh rules"; handle: `gh api repos/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/branches/main/protection` → `required_status_checks.checks` `[{"context":"arch-check","app_id":15368}]`, `strict: false`].

**The reviewer is Greptile** (GitHub App, login contains `greptile`), configured by `greptile.json` in the repo root, read from the PR's source branch [handle: https://www.greptile.com/docs/code-review/greptile-json-reference, read 2026-09-28: settings are read from the PR's source branch and override the dashboard]. Greptile reviewed PRs #1-#62; CodeRabbit reviewed PRs #63-#73 (2026-10-03 to 2026-10-04) and is off: `.coderabbit.yaml` has `reviews.auto_review.enabled: false` and stays for switching again. Greptile works only while Jim gives its GitHub App access to this repo (https://github.com/settings/installations, Greptile Apps > Configure) [stated: Jim, 2026-10-03]: with access removed it stopped; `autoReview` `[]` in `greptile.json` alone did not stop it on PR #62 [handle: check run "Greptile Review" on `7df697a`, 13:13:17Z-13:15:39Z UTC], why is [unverified]. **To switch to CodeRabbit again** (Jim's call): in one PR, set `autoReview` to `[]` in `greptile.json`, `reviews.auto_review.enabled: true` in `.coderabbit.yaml`, and use the CodeRabbit steps of this rule at commit `d688889` (`git show d688889:.claude/rules/04-workflow.md`) in steps 4-6 and in `CLAUDE.md`.

## Pull request + review workflow (every change, in this order)

1. **Work happens on a branch** named `phase-<n>/<topic>` (e.g. `phase-1/bridge`) or `fix/<topic>` (e.g. `fix/s1-export-quality`). Branch from an up-to-date `main`.
2. **Never commit to `main` directly.** This applies from Phase 0b on (the last direct commit to `main` was `63e9185`). The rule is ours to keep: `enforce_admins` is off, so GitHub would let an admin push.
3. **Open a PR** with `gh pr create --fill` after pushing the branch (`git push -u origin <branch>`).
   - **The feature list moves with the code** [stated: Jim, 2026-12-26]: a PR that adds or changes a feature updates its row in `docs\SDK_COVERAGE.md` (status, tool, issue, priority, version and date added) in the same PR. The `arch-check` job runs `engine\tests\sdk-coverage.test.ts`, which fails when a registered tool is not on the page, a name is not in the SDK pin, or a planned row has no issue. Tracking is in the GitHub issues and that page; the vault's feature tracker is updated once the PR is merged.
4. **Wait for Greptile's review.** With `autoReview` `["open"]`, Greptile reviews a PR once, when it is opened. Greptile writes its summary, with a "Confidence Score: n/5" and "Last reviewed commit", into the PR body under `<!-- greptile_comment -->`, and its findings as inline review comments [handle: PR #62 body, 2026-10-03]. Poll the PR body (`gh pr view <n> --json body`), `gh pr view <n> --comments` and the review comments (`gh api repos/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/pulls/<n>/comments`) for Greptile's summary or a comment whose author login contains `greptile`. Never `gh pr edit --body-file` after Greptile has written into the body: it would overwrite the summary. A PR opened before the switch, or one Greptile skipped, is reviewed on request: the PR comment `@greptileai` [handle: PR #44, Jim's "@greptileai please review again" comment, 2026-09-29T11:35:28Z, and the review that followed]. Do not triage or merge before the review arrives. If it does not arrive, stop and tell Jim. A PR whose every file is in `ignorePatterns` (docs only) is not expected to get a review [inference: nothing is left to review]: do not wait; post the triage table with a "no review: docs only" row and go on.
   - **One automatic review per PR, on code defects only** [stated: Jim, 2026-09-28, "Can we tune it so that only actual code errors are called out?", each re-review costing him about $0.50]. `greptile.json` sets it: `strictness` 3, `commentTypes` `["logic"]`, `autoReview` `["open"]` (no review on later pushes), docs and Markdown ignored, and instructions not to enforce `02-sourcing.md`.
   - **Sourcing (rule 02) stays Claude Code's job**: sweep every added doc and comment line for handles and tags before the first push, since the reviewer does not check it.
5. **Triage every Greptile comment** in one table, posted as a PR comment (`gh pr comment <n> --body-file <file>`):

   | file:line | Greptile finding | decision | reason | commit (if fixed) |
   |---|---|---|---|---|

   `decision` is exactly one of **fix**, **reject**, **defer**. Each summary finding and each inline comment gets its own row. When Greptile reports no issues, post the table anyway with a single "no findings" row. A **defer** names where it is tracked (report, handover or issue). A **reject** gives a sourced reason (handle or tag, per `02-sourcing.md`).
6. **A PR merges only when** the triage table is posted, **no fix decisions remain open** and `arch-check` passes (GitHub blocks the merge otherwise). Every **fix** row carries the hash of the commit that fixed it, pushed to the PR branch. **All fixes from one review go in one push.** Pushing fixes does not start a new review (step 4). Claude Code asks Jim before requesting a re-review (`@greptileai`), and does so only when a fix changed code logic in a way the first review did not see; if Greptile reviews again, triage the new comments the same way, in an updated or additional table.
7. **Merge** with `gh pr merge <n> --squash --delete-branch`. Jim may choose `--merge` for phase branches whose history is worth keeping. Then `git switch main && git pull`.
8. **After the merge, update** the vault `LrC_AVG_STATE.md` "Next action".

## Phase gating

- Work only on the phase that `LrC_AVG_STATE.md` names as current. A phase is done only when every acceptance line in PHASES.md is checked with a reproducible handle and Jim has confirmed the Lightroom-side lines.
- Do not start the next phase on your own initiative, even when the current one looks finished. Hand back and wait.
- Phase 0 gates Phase 1: no bridge, params-map or MCP-tool work beyond the Phase 0 scaffold until the six spike reports exist with Jim's observations.

## STOP markers and decisions

- When a directive says **STOP**, stop: report what was done and what is pending, then wait for Jim.
- When a decision belongs to Jim (scope, a spec contradiction, a rule conflict, anything destructive or outward-facing), lay out the options with a recommendation and stop. Do not pick one and carry on.
- **A change to the CLAUDE.md "Module Map" is Jim's decision** [stated: Jim, 2026-10-13, "Yes, please run that PR"]: a new cross-module import, a new module, or a removed one. When `npm run arch:check` fails with `not-in-allowed` or `engine/src entries not in the Module Map`, first try to move the code so the import is not needed. If the edge still looks right, stop and ask Jim, naming the edge (`A → B`, the files), why it is needed, and the alternative. After his yes, the PR changes the Module Map table and `MODULES` in `.dependency-cruiser.cjs` together, reruns `npm run arch:graph`, and lists each added or removed edge in its description under a "Module Map changes" heading. Never add entries to `.dependency-cruiser-known-violations.json`, and never loosen a rule in `.dependency-cruiser.cjs` to turn `arch-check` green.
- Open decisions go in the handover or report under "Decisions for Jim".

## Steps for Jim (decided by Jim 2026-09-23 and 2026-09-24)

Any procedure Jim carries out (spike runs, Lightroom actions, PowerShell commands) is **automated first, then written as a short numbered checklist** he can follow literally:

- **Automate first.** Jim clicks in Lightroom, runs at most one PowerShell command per spike, and says "done". Harnesses save their own results to `%TEMP%\LrC-AVG\<Sn>\` (plugin output stays in temp, see `03-lightroom.md`), and Claude Code collects them. Never ask Jim to open temp files, use Notepad, copy/paste strings or console output, edit JSON by hand, or take screenshots unless nothing else can capture the result. [stated: Jim, 2026-09-24: "eliminate the copy/paste, especially from temp files … simplified, toned down, and automated where possible"]
- Anything only Jim can observe is asked by the harness and saved with the results. By default the harness asks in a Lightroom dialog (tick boxes / yes-no). Jim may choose another way for a given check, such as y/n questions in the PowerShell window running it. His choice is recorded, with the date, in that check's report ("Purpose"), and it then counts as following this rule. [stated: Jim, 2026-09-26, "Amend rule 04"; first used for the Phase 1 check, `docs\reports\phase1\PHASE1.md`]
- **Every step is required.** Never write "optional", "your call" or "if you want". If a step is not needed, leave it out. A conditional step is allowed only with a mechanical trigger ("If the dialog shows X, do Y").
- Give exact menu paths, exact copy-paste commands and what Jim should see. Don't assume Jim knows what Claude Code knows (file formats, keys, logs).
- Put troubleshooting under a separate "If something goes wrong" heading, written as if/then rules.
- Harness dialogs must state outcomes plainly, with a headline (WORKED / FAILED, "put back: YES/NO"), so an error cannot pass as "no errors" (S1 run 1: the dialog hid `error loading thumb`).
- Jim does not commit. When Jim edits a report file by hand, Claude Code carries his edits onto a branch and through the PR workflow.

## Reports

- Every phase and spike gets a report (format, repo and vault copies: the `lrc-avg-checks` skill, "Reports"). Report changes go through the PR workflow above.
- Handover documents (`docs\PHASE<n>_HANDOVER.md`) open with explicit self-attribution: which session wrote it, what was built, what Jim must run, what is still unverified. A fresh session reads the handover first and trusts it over re-deriving from code.
- At the end of a directive, update `LrC_AVG_STATE.md` (status and "Next action").

## Commits

- Commit only what the task needs. Fixtures and `logs\*` are never committed; check `git status` before every commit.
- Before pushing: `npm run build`, `npm test`, `npm run typecheck`, `npm run arch:check`.
- End commit messages with the attribution line the session's instructions give.
