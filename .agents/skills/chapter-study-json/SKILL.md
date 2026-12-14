---
name: chapter-study-json
description: Generate self-contained chapter study JSON (theory + practice) from Designing Data-Intensive Applications or similar technical books. Use when the user asks to create study material for a chapter, generate a chapter JSON, do the same for chapter N, or produce first_chapter.json / second_chapter.json style files.
---

# Chapter Study JSON Generator

Create study material JSON for one book chapter. Follow these instructions exactly. Match tone and density of existing `*_chapter.json` files in the repo root.

## Workflow

1. Identify the book file and target chapter (e.g. `do the same for chapter 2`).
2. Read **only** the requested chapter from the book. If page extraction looks malformed, re-check page order before writing output; external official documentation for real-world tool/workflow verification is still required by step 3.
3. Before drafting each practice item, verify the real-world tool and workflow as [STYLEGUIDE Section 11](../validate-practice-tasks/STYLEGUIDE.md#11-real-world-tools-and-workflow) requires.
4. Draft ~10–15 theory items and 1–5 practice briefs (unless the user asks otherwise), using the verified real-world tools and workflow.
5. For every Docker-backed practice item, ensure the matching assets under `practice-setups/tasks/chN-pI/` package those same tools and artifacts. Follow [the setup maintainer workflow](../../../practice-setups/README.md); do not modify unrelated task setups.
6. Save as `<chapter_name>.json` or the filename the user requested (repo convention: `first_chapter.json`, `ninth_chapter.json`, …).
7. Validate that the JSON parses and run lints/diagnostics on the file when available.

## Output structure

Valid JSON with chapter `number`, exact chapter title in `name`, plus `theory` and `practice`:

```json
{
  "number": 1,
  "name": "name of the chapter",
  "theory": [
    {
      "question": "Short practice task, no question mark.",
      "answer": "Headline answer in 1-3 sentences — the first thing you'd say when summarizing the topic.\n\n\"Short author quote.\"\n\nDeep dive with enough context to answer without reopening the book.\n\nComment: brief real-world note or proof link."
    }
  ],
  "practice": [{
    "task": "[PostgreSQL] Learn how to work with a concrete database concept.",
    "question": "Requirements, task-relevant starter code, and expected results without completed solution logic.",
    "answer": ""
  }]
}
```

Leave each new practice `answer` empty. The practice-validation workflow fills it
with the most recently tutor-accepted blind solution; chapter creation must not
invent a separate reference solution.

## Theory questions

- Open-ended but concrete; prefer day-to-day software engineering over abstract, philosophical, or historical questions.
- Avoid vague academic jargon in the question. Lead with a concrete scenario, then optionally name the term. Prefer "You have a User object with nested job and education lists; what problems appear when storing it in relational tables?" over "Explain object-relational impedance mismatch."
- Put concrete examples in the question when choosing a model, tradeoff, database, or query style.
- Write questions as short practice tasks, not full sentences when possible.
- Outside direct author quotes, do not write `from the book`, `in the book`, or `the book says` — use plain technical explanation.
- Group related topics into one item. Convert theory into practice when doing something concrete teaches better (queries, migrations, modeling, tradeoffs).
- Aim for ~10–15 focused theory items unless asked otherwise.

## Answers

- Audience: software engineer preparing for SWE / system-design interviews. Write like a senior engineer explaining to a peer — neutral, technical, depth-first. Do not pepper answers with "interview" or "interviewer".
- Every answer must include at least one short author/book quote. Each `answer` is a string.
- Structure: headline (1–3 sentences) → quote → deep dive → optional `Comment:`.
- Usually 150–400 words; longer when covering several sub-concepts.
- Use `\n\n` between sections; use `\n` inside sections where it helps (label, data shape, query, conclusion).
- Comparisons: define the difference before pros/cons/examples. If the question lists examples, analyze each and name the recommended choice.
- No coaching phrases ("what an interviewer wants", "don't sound naive", "show you've shipped this").
- Optional `Comment:` with a real-world tie-in and proof/source link when adding external knowledge.

## Practice block

- Every practice item follows the [practice styleguide](../validate-practice-tasks/STYLEGUIDE.md), the single source of truth for title, brief layout, starter code, Docker setup, verification tests, and tool choice. Do not restate its rules here.
- Include when the chapter supports a concrete architecture or design exercise.
- Prefer original scenarios unless the user asks to stay close to the book.
- When it does not distort the verified workflow, prefer tools accessible through common clients such as DBeaver.
- Aim for ~1–5 practice items unless asked otherwise.

## General rules

- Write for readers who may not have read the book. Every question and answer
  must stand alone: define terms and explain the scenario, data flow, and technical
  reasoning directly.
- Don't include images or references to book structure (the user doesn't see
  them). This includes figure numbers — never write `Figure 6-11`, `see Figure 3`,
  `Chapter 9`, `as discussed in Chapter 3`, or similar. Explain the idea in words
  instead: describe the scenario, data flow, or before/after state so the reader can
  follow without opening the book.
- Author quotes are fine and encouraged, but surround them with enough explanation
  that the quote is understandable on its own.
- Wrap coding blocks into ```\n{content}\n```.

## Validation checklist

- [ ] JSON parses
- [ ] `number` and exact `name` set
- [ ] Theory answers include a quote and are roughly 150–400 words when applicable
- [ ] No book-structure / figure references
- [ ] Every practice item passes the styleguide [quick checklist](../validate-practice-tasks/STYLEGUIDE.md#quick-checklist) except rule 6
- [ ] Every new practice `answer` is empty pending an accepted blind solution from practice validation
- [ ] Lints/diagnostics clean when available
