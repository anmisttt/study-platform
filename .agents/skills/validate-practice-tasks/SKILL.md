---
name: validate-practice-tasks
description: >-
  Orchestrates styleguide gate → correctness review → blind solve → tutor grade
  → repair loop for chapter practice items using practice-styleguide,
  practice-correctness, practice-solver, practice-grader, and practice-editor
  subagents. Use when validating practice tasks, checking setups and briefs,
  improving practice JSON until tutor score 5, or when the user
  mentions practice validation / reproducibility / styleguide compliance.
---

# Validate practice tasks

Goal: each practice item matches the [practice styleguide](STYLEGUIDE.md), has a technically sound task and setup, is reproducible from `task` + `question` alone, and yields a blind solution that gets tutor score 5 (majority of trials). The most recently accepted blind solution becomes the stored `answer` that the app displays as the practice reference.

## Answer boundary

- The answer is only the text the user submits. During local validation, it is only the blind solver's full `proposedSolution` output, copied verbatim into `answer.md` for the CLI.
- Local files (including `notes.txt`), filesystem paths, tool output, runtime state, and the solver's separate `evidence` field are not part of the answer. They may establish reproducibility, but must not supply missing code, reasoning, or results for grading. A statement that a file contains an explanation is not the explanation.
- Briefs must explicitly ask learners to include every graded deliverable in their submitted answer. Local implementation files remain valid exercise artifacts, but required explanations must not be requested only in a local notes file. Correctness review flags such gaps before solving.
- Require the solver to include the actual code, explanations, and requested result excerpts in `proposedSolution`. Do not assemble an answer from other artifacts, substitute a different answer file, or add material on the solver's behalf. If the solver also writes `answer.md`, verify it exactly matches `proposedSolution`.
- Before accepting a grade, check submission completeness using only the brief and submitted answer. Missing required content fails this check even if local tests pass or the tutor awards 5. Record the omission; do not infer it from unsubmitted artifacts.

## Subagents

| Agent | Role |
| --- | --- |
| `practice-styleguide` | First gate: styleguide compliance; pass → correctness, fail → editor |
| `practice-correctness` | Second gate: Bugbot-style review of task + setup; pass → solver, fail → editor |
| `practice-solver` | Blind reproduce + solve from pasted brief only |
| `practice-grader` | Run `npm run grade-practice` and hypothesize failures |
| `practice-editor` | Minimal edits to that one practice item |

## Styleguide

[STYLEGUIDE.md](STYLEGUIDE.md) is the single source of truth for practice item rules, including the Docker layout and verification tests. Every round starts with `practice-styleguide`. Do not skip this gate.

Each agent's read and write scope lives in its own `.codex/agents/<name>.toml`; the parent enforces those scopes plus the isolation rules below.

## CLI (from `backend/`)

Requires `OPENAI_API_KEY` (same as the server tutor).

```bash
npm run grade-practice -- --list
npm run grade-practice -- --chapter <id> --index <n> --dump-brief
npm run grade-practice -- --chapter <id> --index <n> --answer-file <path> --trials 3
```

Chapter ids match `backend/src/chapters.ts` (e.g. `tenth_chapter`). `--index n` is the zero-based array index, so its lab tag and setup directory are `chN-p(n+1)` (see the [tag convention](../../../practice-setups/README.md#tag-convention)).

## Round log

Append one line per gate, solver and grader outcome, and one on promotion:

```bash
npm run log-validation-round -- --chapter <id> --index <n> --round <r> \
  --gate styleguide|correctness|solver|grader|promote \
  --status pass|fail|blocked|setup_failed \
  [--violations id1,id2] [--score N] [--trials N] [--note "one line"]
```

Lines land in `.practice-validation/rounds.jsonl`, each stamped with a 12-char content hash of `task` + `question` + the matching setup assets. Editing the item starts a new series, so rounds that scored the old wording never mix into its statistics. Never read this log inside the loop: it is history for later analysis, not a cache, and every gate still reruns.

Read the summary before drafting or repairing items:

```bash
npm run log-validation-round -- --report
```

Violations that recur across current versions are the signal to fix [STYLEGUIDE.md](STYLEGUIDE.md) or the drafting rules in `chapter-study-json`, instead of repairing the same defect item by item.

## Loop (max 5 rounds)

For each `(chapterId, practiceIndex)`:

### 0. Styleguide gate (first agent)

Delegate to **practice-styleguide** with:

- `chapterId`, `practiceIndex`
- Path to the chapter JSON under `backend/src/data/`
- Matching setup path under `practice-setups/tasks/chN-pI/` when it exists

If `status` is `fail` (`handOff`: `practice-editor`):

- Skip correctness, solver, and grader for this round.
- Delegate to **practice-editor** with the styleguide JSON (`violations`, `feedbackForEditor`) and the matching setup path.
- Then **increment round** and return to step 0 with a fresh workdir (do not reuse old solver files).

If `status` is `pass` (`handOff`: `practice-correctness`) → continue to step 0b.

Log the outcome either way: `--gate styleguide --status pass|fail`, passing the styleguide JSON `violations` on a fail.

### 0b. Correctness review (second agent)

Delegate to **practice-correctness** with:

- `chapterId`, `practiceIndex`
- Path to the chapter JSON under `backend/src/data/`
- Matching setup path under `practice-setups/tasks/chN-pI/` when it exists

Launch exactly one `practice-correctness` subagent per round after a styleguide pass (`run_in_background: false` unless the user asks otherwise). Use this prompt shape:

```text
chapterId: <id>
practiceIndex: <n>
chapterFile: <absolute path to backend/src/data/..._chapter.json>
setupPath: <absolute path to practice-setups/tasks/chN-pI, or "none">
```

If `status` is `fail` (`handOff`: `practice-editor`):

- Skip solver and grader for this round.
- Delegate to **practice-editor** with the correctness JSON (`findings`, `feedbackForEditor`) and the matching setup path.
- Then **increment round** and return to step 0 with a fresh workdir.

If `status` is `pass` (`handOff`: `practice-solver`) → continue to step 1.

Log the outcome either way: `--gate correctness --status pass|fail`, passing the `error` finding ids as `--violations`.

After the subagent finishes, keep a compact note in the round report: pass/fail and, on fail, a short table of error findings (`severity`, `location`, `finding`) sorted with `error` first — same spirit as a Bugbot summary. Do not fix findings yourself; the editor owns edits.

### 1. Prepare isolation

```bash
npm run grade-practice -- --chapter <id> --index <n> --dump-brief
```

Create workdir from `workdirHint` (under `.practice-validation/`, gitignored). Write `brief.json` there with **only** `task` and `question`.

If the brief references `ghcr.io/anmisttt/lab:`, build the tag locally first so the solver can run the brief verbatim (Docker prefers the local image when present):

```bash
cd practice-setups && ./build.sh <tag>   # e.g. ch3-p9
```

For compose-stack tasks, run `init` and `docker compose up -d` in the workdir after the solver copies scaffold files.

### 2. Solver

Delegate to **practice-solver** with:

- Absolute workdir
- Pasted `task` + `question` only (no `answer`, no chapter path, no prior repair notes)

If `status` is `setup_failed` or `blocked` → skip grader; go to editor with solver JSON (still run the artifact check below).

Log the solver turn: `--gate solver --status pass|blocked|setup_failed` (a solved brief logs as `pass`), with `--note` naming what the brief failed to supply.

If `solved` → write the complete `proposedSolution` verbatim to `answer.md` in the workdir. A summary or pointer to a local file is not a substitute for the submitted answer; enforce the answer boundary above.

### 2b. Artifact check (parent must enforce)

After every solver turn — pass or fail — verify the solver left **no runtime artifacts** outside the workdir:

```bash
# From the repo root
test ! -e etcd-data && test ! -e default.etcd
# Lab containers from docker-backed briefs:
docker ps -a --filter name=lab-ch --format '{{.Names}}'   # expect empty
# If the task used Docker etcd:
docker ps -a --filter name=etcd-dev --format '{{.Names}}'   # expect empty
# Compose projects started from scaffold:
docker compose ls -a   # expect no leftover lab stacks
```

Also scan the repo root (and the solver's reported cwd, if different) for other unexpected dirs/files created by the run (WAL/snap stores, orphaned containers, leftover background etcd processes).

- If leftovers exist: remove them now, treat as a solver process failure in the round report (`cleanup` incomplete), and tell the next solver round explicitly that cleanup is mandatory. Do **not** leave `etcd-data/` (or similar) in the repo.
- Confirm solver JSON has `cleanup.done: true` and empty `leftRunning`. If missing or false, same treatment as leftovers.
- Workdir contents under `.practice-validation/` are expected and are not leftovers.

### 3. Grader

Delegate to **practice-grader** to run `--answer-file` on `answer.md`.

Pass only when the grader reports `submissionComplete: true` and CLI `pass` is true. On pass → continue to step 3b.

On fail → use grader `hypothesis` + `feedbackForEditor`.

Log the grade: `--gate grader --status pass|fail --score <rating> --trials <n>`.

### 3b. Promote the accepted solution

After a passing grade, replace only the target practice item's `answer` with the
exact contents of `answer.md`, stripped only of markdown decoration that
[STYLEGUIDE.md](STYLEGUIDE.md) Section 5 forbids (see Section 6). This promotion
is the only point in the workflow that writes `answer`; do not independently
generate, repair, review, or re-grade it. If the workflow accepts more than one candidate before it stops, the most
recently accepted candidate is the stored answer.

Validate that the chapter JSON still parses, then stop success. Do not change
`task`, `question`, theory items, or any other practice item during promotion.

Log the promotion last, after the write: `--gate promote --status pass --score <rating>`. Run it before the content hash can change again, so the series closes against the wording that was graded.

### 4. Editor

Delegate to **practice-editor** with solver/grader and/or styleguide/correctness JSON, the chapter file path, and the matching setup path. Then **increment round** and return to step 0 with a **fresh** workdir (do not reuse solver files that saw old wording).

### 5. Stop

After 5 failed rounds, stop and report remaining issues for human review. Do not keep editing.

## Isolation rules (parent must enforce)

- Never let practice-solver read `backend/src/data/*.json` or answer text.
- Never put tutor comments or the stored `answer` into the solver prompt.
- After each solver turn, run the artifact check (step 2b). Repo-root leftovers like `etcd-data/` must be deleted before the next round or final report.

## Success criteria

1. Styleguide gate passed on the final item (`practice-styleguide` status `pass`).
2. Correctness gate passed on the final item (`practice-correctness` status `pass`, no `error` findings).
3. The submitted answer is self-contained for all graded requirements (`submissionComplete: true`, empty `missingFromSubmission`) and a majority of `--trials` ratings are ≥ 5. Local artifacts or execution evidence cannot fill gaps in the answer.
4. Solver did not need steps absent from the question.
5. The most recently accepted blind solution is stored in `answer` verbatim, apart from Section 5 decoration, without a second grading pass.
6. No leftover runtime artifacts outside the workdir (e.g. no `etcd-data/` at repo root, no leftover `etcd-dev` container).
7. Every gate, solver turn, grade and promotion in this run is logged to `.practice-validation/rounds.jsonl` under the current content hash.
