# Practice task styleguide

Canonical format for every `practice[]` item in `backend/src/data/*_chapter.json`. This file is the single source of truth for practice item rules: skills and agents link to it instead of restating them.
Fields: `task` (short title), `question` (student-facing brief), `answer` (the displayed practice reference, populated with the most recently tutor-accepted blind solution; it may be empty before validation).

## 1. Purpose-led title and reproducible task

- `task` must begin with a concrete technology label in square brackets and explain the main learning purpose in plain, learner-oriented language. When several technologies are used, list them inside the brackets separated by a comma and one space, for example `[Kafka, PostgreSQL]`; do not join them with `+`, `/`, or `vs`. Prefer a concise outcome such as `[RDFLib, SPARQL] Learn how to work with triple stores.`
- Do not use the title as a compressed implementation instruction or data-model description, such as `Query package dependencies as subject-predicate-object triples.` Put those mechanics in the numbered tasks instead.
- Keep the title free of Markdown emphasis, task numbering, and setup details beyond the required leading `[Technology]` label.
- The item is a hands-on exercise a student can run locally, not a free-form essay.
- Steps are concrete and reproducible from `task` + `question` alone (filenames, commands, expected signals).
- A careful student should not need unspoken tools, ports, env vars, or side knowledge.
- Required starter files come from the stated container `init`, another named artifact, or a task-relevant scaffold shown inline in `question`.

## 2. Fenced code blocks

- Every allowed code or shell snippet in `question` must be wrapped in triple-backtick fences (```).
- In `question`, code fences may contain operational lab commands or task-relevant starter code. Starter code must remain incomplete and must not contain completed solution logic.
- Do not leave multi-line code as indented plain text outside fences.
- Put a language tag on the opening fence when the block is one of the supported highlight languages. The UI highlights from the fence tag only (no content auto-detect); unlabeled or unknown tags render as plain escaped text.
- Supported highlight languages (and aliases):
  - `sql` — also `pgsql`, `postgres`, `postgresql`, `plpgsql`
  - `python` — also `py`
  - `bash` — also `sh`, `shell`, `zsh`
  - `json`
- Example: use ` ```sql ` / ` ```python ` / ` ```bash ` / ` ```json `, not a bare ` ``` `.

## 3. Cut blocks

- Use a cut when a large supporting section should start hidden and be revealed when the learner clicks its title. Put the opening marker `:::cut Title` and closing marker `:::` on their own lines. The title is required and must be a short, specific description of what the cut reveals.
- A cut may contain plain text, lists, and one or more fenced code blocks. Keep language tags on code fences inside cuts. Do not nest cuts.
- In `question`, put large code blocks and long text sections whose purpose is observing or inspecting the current state of the system under a cut. This includes bulky status or schema queries, topology snapshots, logs, metrics, `EXPLAIN` output, baseline/current-state output, and the detailed scaffold or schemas needed to understand it. The cut title is the visible instruction; its body may contain the observation commands and success signals.
- Do not use cuts to hide prerequisites, required numbered tasks, or short safety warnings.

Example:

````
:::cut Observe the current cluster state
Run the inspection commands before making changes.

```bash
docker compose ps
docker compose exec broker kafka-topics --bootstrap-server localhost:9092 --describe
```

Record the current leader and replica assignment for comparison after the change.
:::
````

## 4. Numbered task steps

- Student work items in `question` must be numbered: `1.`, `2.`, `3.`, …
- Prefer a short lead-in such as `Tasks:` then the numbered list.
- Do not use only bullets or unnumbered paragraphs for the required work.
- Do not organize work as `Part A`, `Part B`, lettered sections, or prose references to those labels. Convert each required part into the numbered task list and refer back to it as `Task 1`, `Task 2`, and so on.

## 5. No markdown decoration outside code fences

- In `task`, `question`, and `answer`, do **not** use markdown headings or other structural markdown outside fenced code. Turn a section heading into a plain prose line or a numbered list item.
  - Forbidden outside fences: `#` / `##` / … headings, `**bold**`, `*italic*` emphasis used as decoration, `>` blockquotes, horizontal rules.
- Allowed outside fences: plain prose, numbered/bulleted lists, inline `` `backticks` `` for short identifiers/commands, `|` tables, and the cut markers defined in Section 3.
- Inside fenced code, language-native `#` comments and other syntax are fine.
- Use a `|` table to compare items across properties. The UI renders consecutive lines that start and end with `|` as one table. The first row is the header, and a `| --- |` divider row under it is optional. Cells may use inline `` `backticks` `` and links but cannot contain a literal `|`.

```
| Property     | OLTP                   | OLAP                    |
| Read pattern | Few records, by key    | Aggregate over many     |
| Bottleneck   | Disk seek time         | Disk bandwidth          |
```

## 6. Accepted solution storage

- Do not author or style-check `answer` before solving. Validation judges only a blind solution against `task` + `question`.
- After the tutor accepts a blind solution, store that solution verbatim in `answer`. Do not create or grade a separate reference solution.
- The stored `answer` must meet Section 5. The solver writes its solution that way; if it still contains forbidden decoration, strip only those markers when storing, and change no wording and nothing inside fenced code.
- Number the answer by the brief's tasks: each deliverable sits under a numbered item whose number is the task it answers, so Task 5's output is under `5.`. Give each task its own item. When one complete file holds the work of several tasks, number its item with that task range, for example ``1–3. Complete `lab.py`:``. Skip tasks with nothing to submit instead of renumbering from `1.`.
- Keep prose short. Under each task item, write short bullets of one or two sentences instead of long paragraphs, and do not hard-wrap lines, because the UI keeps every line break. When the brief asks for a sentence count, write one sentence per bullet; when it asks for one paragraph, keep that paragraph short.
- When validation accepts another solution later, replace `answer` with that most recently accepted solution.

## 7. Separate starter code from task instructions

- `question` may include task-relevant starter code, incomplete function bodies, and short edit-site markers such as `-- implement: ...` or `# TODO: ...`. These markers are encouraged when they make the intended edit location obvious.
- Keep markers terse: identify the feature or location only. Do not put detailed requirements, algorithms, acceptance criteria, expected outputs, or step-by-step implementation guidance inside code comments.
- Put the full requirements after the relevant code block in the numbered `Tasks:` list. The numbered tasks are the single source of truth; do not duplicate or split their instructions between code comments and prose.
- Starter code must not contain completed solution logic or near-complete pseudocode.
- Non-task infrastructure code, including schema creation and seed inserts that the student is not meant to implement, belongs in container initialization rather than the student-facing scaffold. When schema or data changes are student work, the starter SQL may mark the edit sites only.
- Allowed prose details include artifact and object names, required columns or interfaces, constraints, required operations or algorithms, filenames, behavioral requirements, and expected outcomes.

Allowed pattern:

```sql
-- implement: lookup-table schema
-- TODO: migrate raw job postings into normalized tables
```

Tasks:

1. Create `companies`, `cities`, and `job_categories`, each with an `id` and unique `name`.
2. Create `job_postings` with foreign keys, then migrate `job_postings_raw` using distinct lookup inserts and a join-based migration. Use the renamed company values produced in Task 1.

## 8. Prerequisites and install guidance

- Before the setup, list everything that must be installed or available (runtime, CLI tools, Docker, packages, OS notes).
- If nothing beyond a common language runtime is needed, say so explicitly in one prose line (e.g. `Prerequisites: Python 3.10+`) and skip the install block.
- When install or start steps are required, put them in **one** fenced code block (prefer `bash`) — not as inline prose commands. Use `#` comments to label OS/platform variants and confirm steps.

Example (native install):

````
Prerequisites: PostgreSQL 16+ with `psql` on your PATH.

```bash
# macOS
brew install postgresql@16
brew services start postgresql@16

# Debian/Ubuntu
sudo apt install postgresql

# Confirm install
psql --version
```
````

## 9. Docker-backed setups (GHCR)

Tasks that need databases, brokers, or pip-heavy tooling should use a published lab image instead of brew/apt install steps.

- Prerequisites line: `Prerequisites: Docker Engine 24+ (or Docker Desktop).`
- Start with prerequisites and a short description of the lab.
- Write `Setup:` as plain text, followed by one fenced `bash` block containing only initialization and startup commands, such as the scaffold copy plus `docker compose up`.
- Image reference: `ghcr.io/anmisttt/lab:ch<N>-p<I>`, following the [tag convention](../../../practice-setups/README.md#tag-convention).
- Bulk seed data and schema that are not student work live in the image and are provisioned during container initialization (Section 7).
- The image's `init` command supplies starter files. Multi-service labs: `init` copies `docker-compose.yml`; student runs `docker compose up -d` on the host.
- Put optional inspection and reference material, including detailed schemas, seed data, starter code, and current-state explanations, in one cut (Section 3), for example `:::cut Observe the current state`.
- When the scaffold creates files, run `ls -l` inside the observation block and list the expected filenames as prose after that block.
- Close the cut before `Tasks:` so the numbered work remains visible outside it.
- Put operational Docker commands beside the numbered task that uses them, not in the initial setup block.
- Indent fenced blocks and continuation text inside a numbered task by three spaces so the UI renders them at `.formatted-text__numbered-body` width.
- Make teardown the final numbered task. Keep a short teardown command inline, for example: ``5. Tear down the Docker stack with `docker compose down -v`.``
- **Never** tell students to run DB/client CLIs on the host (`psql`, `clickhouse-client`, `mysql`, `mongosh`, `etcdctl`, …) when the lab runs in Docker. Always prefix with the container entrypoint:
  - Single container: `docker exec -i lab-chN-pI …` (use `-i` for stdin redirects; `-it` for interactive).
  - Compose stack: `docker compose exec -T <service> …` (use `-T` for stdin redirects / scripts; omit `-T` for interactive).
  - Wrong: `clickhouse-client --multiquery < setup.sql`
  - Right: `docker compose exec -T clickhouse clickhouse-client --multiquery < setup.sql`
- Do not add a second Prerequisites line that asks for host `psql` / local Postgres / ClickHouse when the GHCR image or compose stack already provides the engine.
- If a student script shells out to a client CLI, the subprocess must use `docker exec` / `docker compose exec` (or a language driver to the published port) — not a bare host binary.

Example (single container):

````
Prerequisites: Docker Engine 24+ (or Docker Desktop).

Setup:

```bash
docker run -d --name lab-ch1-p1 -p 5432:5432 ghcr.io/anmisttt/lab:ch1-p1
docker run --rm -v "$PWD:/out" ghcr.io/anmisttt/lab:ch1-p1 init
```

:::cut Observe the current state
```bash
ls -l
```

Expected lab file: `setup.sql`.
:::

Tasks:

1. Complete `setup.sql`, then apply it inside the container:

   ```bash
   docker exec -i lab-ch1-p1 psql -v ON_ERROR_STOP=1 -U postgres -d retail_lab < setup.sql
   ```

2. Tear down the Docker lab with `docker rm -f lab-ch1-p1`.
````

Example (compose / ClickHouse):

````
Prerequisites: Docker Engine 24+ (or Docker Desktop).

Setup:

```bash
docker run --rm -v "$PWD:/out" ghcr.io/anmisttt/lab:ch4-p9 init
docker compose up -d
```

:::cut Observe the current state
```bash
ls -l
```

Expected lab files: `docker-compose.yml` and `setup.sql`.
:::

Tasks:

1. Complete and apply `setup.sql`:

   ```bash
   docker compose exec -T clickhouse clickhouse-client --multiquery < setup.sql
   ```

2. Tear down the Docker stack with `docker compose down -v`.
````

Stdlib-only Python tasks (no broker/DB) stay on native Python prerequisites and do **not** need a lab image.

## 10. Compact verification tests

- When a practice implementation has concrete observable behavior, include a compact automated test for its essential requirements. Plain language-native assertions are sufficient.
- When the learner implements functions or methods, also ship unit tests that call each of those functions directly, with every learner-implemented function covered by at least one test. Keep them few (at most 10 for the task), one behavior per test on a small hand-built input, and give each assertion a message that states the rule the implementation must follow, so a failure explains how the function should behave. A function the learner has not written yet reports as not implemented, not as a crash. The brief runs the unit tests before any end-to-end test.
- For Docker-backed tasks, deliver the test in the matching image/scaffold and run it through the container from a numbered task. For tasks without a Docker setup, include the test or assertion snippet directly in `question` together with its run command.
- Assert outcomes, not the learner's exact code structure. Keep the test small and concrete, and do not add a test framework, dependency, service, fixture layer, or helper abstraction solely for it.
- In `question`, use a short verification instruction such as `Run the tests:` followed by the command. Do not list expected values, cases, or assertions again when the supplied test already expresses them. This does not remove implementation requirements the learner needs before running the test.
- Keep test and scaffold code readable top-down: a learner should see the inputs and the call under test inside the test function itself, even at the cost of some repetition. Prefer inline setup over many small helpers; add a helper only when it removes substantial repeated logic or separates a genuinely distinct step, and keep the helper count small.
- Add a comment in test code only when the check's purpose or timing would otherwise be unclear. Omit comments that narrate obvious setup, repeat a test name, or translate an assertion into prose.
- Pure explanation, observation, and design exercises may omit automated tests when they have no meaningful behavior to assert.

## 11. Real-world tools and workflow

- Before writing the task or its setup, understand how practitioners perform the work in a real system. Verify the current product, native CLI/API, configuration and data formats, normal command sequence, and expected signals using official documentation or another primary source.
- Use those real-world tools in the task, starter scaffold, and container setup. All three must describe and exercise the same instrument and workflow.
- Prefer native interfaces and artifacts: for example, the product's actual client, migration/config files, schemas, and operational commands—not a custom script that imitates the product's behavior.
- A laptop lab may reduce scale, replicas, partitions, data volume, or runtime, but it must preserve the essential practitioner workflow and the concept being taught.
- Do not substitute a mock, toy database, in-memory reimplementation, or hand-written simulator when the authentic tool can run safely in Docker. If the authentic workflow cannot be made runnable, choose a different practical exercise rather than silently teaching an imitation.
- Verify version-specific commands and APIs against the tool version pinned by the setup, then smoke-test the documented workflow before considering the item complete.

## 12. Coherent identifiers without stray prefixes

- Use clear, domain-relevant names for tables, collections, topics, files, services, variables, and other learner-facing artifacts.
- Do not carry unrelated, legacy, or copied prefixes into a lab. For example, a Chapter 3 practice must not expose tables named `ch2_packages`, and an isolated lab must not retain an old task tag or product name in its identifiers.
- Do not add chapter-number or practice-number prefixes merely to make names unique. Isolated lab environments should normally use plain names such as `packages`, `dependencies`, or `job_postings`.
- When a prefix is genuinely required to avoid a collision in a shared environment, make its purpose obvious, derive it from the current lab, explain it briefly, and use it consistently across the question, scaffold, seed data, verification tests, and accepted solution.

## Quick checklist

The styleguide gate checks every rule except 6, and rule 5 only in `task` and `question`. The validation parent enforces rule 6 and rule 5 for `answer` at promotion. The gate reports one `checks` entry per id below.

| # | Rule | Where | Check ids |
| --- | --- | --- | --- |
| 1 | Title begins with `[Technology]` (or comma-separated `[Technology, Technology]`) and states the learning goal; exercise is hands-on, reproducible from the brief, and its starter files are reachable | `task`, `question` | `purpose_led_title`, `reproducible`, `scaffold_access` |
| 2 | Operational commands and task-relevant starter code use tagged fences | `question` | `fenced_code` |
| 3 | Large current-state inspection code/text is inside a titled cut; prerequisites and numbered tasks stay visible outside it | `question` | `current_state_cut` |
| 4 | Required work uses numbered tasks `1.`, `2.`, …; no `Part A` / `Part B` or lettered sections | `question` | `numbered_steps` |
| 5 | No `#` headings / decorative markdown outside fences, except `\|` tables and defined cut markers | `task`, `question`, `answer` | `no_md_decoration` |
| 6 | Validation stores the most recently tutor-accepted blind solution verbatim, with only Section 5 decoration stripped; it is numbered by the brief's task numbers and uses short bullets instead of long prose; no separately authored or graded reference | `answer` | — |
| 7 | Starter code contains no completed solution and may use terse implement/TODO markers; detailed instructions appear only in numbered tasks after the code block | `question` | `no_solution_leakage`, `instruction_separation` |
| 8 | Prerequisites listed; non-trivial installs in one commented fenced block | `question` | `prereqs_install` |
| 9 | Docker tasks: GHCR image supplies non-task setup and the brief follows the Section 9 layout | `question` | `docker_backed` |
| 10 | Testable behavior has a compact outcome-focused test delivered in the Docker scaffold or inline for a non-Docker task; every learner-implemented function has a direct unit test (10 at most per task) whose failure message states the expected rule; the brief gives only a short run instruction instead of repeating assertions; each test keeps its inputs and calls visible instead of spreading them across small helpers; and test comments explain only non-obvious intent or timing | `question`, setup assets | `compact_tests` |
| 11 | Task and setup use a verified real-world tool, native workflow, and matching versioned commands; scale reduction does not replace the tool with a toy | `question`, setup assets | `real_world_tools` |
| 12 | Learner-facing artifacts use clear domain names with no unrelated, legacy, copied, or unnecessary chapter/task prefixes | `question`, setup assets, `answer` | `clear_identifiers` |
