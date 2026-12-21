import path from "path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import dotenv from "dotenv";
import type { LangfuseClient } from "@langfuse/client";
import { TUTOR_MODELS, type QuestionType } from "@study-platform/shared";
import { cases } from "../evals/cases.js";
import {
  caseIdOf,
  datasetName,
  resolveCases,
  syncDataset,
  type DatasetItem,
  type Resolved,
} from "../evals/dataset.js";
import { metricsFor, scoreCase, tolerance, type CaseResult, type Metrics } from "../evals/metrics.js";
import { langfuseClient } from "../observability/client.js";
import { initializeLangfuseTracing, shutdownLangfuseTracing } from "../observability/langfuse.js";
import { loadSystemPrompt } from "../prompts/loadSystemPrompt.js";
import { Tutor } from "../services/tutor.js";
import type { Trial } from "../services/trials.js";

dotenv.config({ path: path.join(import.meta.dirname, "../../.env") });
dotenv.config({ path: path.join(homedir(), ".env") });

// A run fails outside these; move them only with eval results that justify it.
const thresholds = { minAccuracy: 0.7, maxFalsePassRate: 0.05 };

const maxConcurrency = 4;

type Args = {
  trials: number;
  promptLabel: string;
  limit?: number;
  json?: boolean;
};

type Failure = { id: string; message: string };

function usage(): never {
  console.error(`Usage:
  npm run eval
  npm run eval -- --trials 5 --prompt-label staging

Options:
  --trials N            Tutor evaluations per case (default: 3).
  --prompt-label LABEL  Langfuse prompt label to grade with (default: production).
  --limit N             Only run the first N cases.
  --json                Print machine-readable JSON only.
`);
  process.exit(1);
}

function parseArgs(argv: string[]): Args {
  const out: Args = { trials: 3, promptLabel: "production" };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--trials":
        if (!next || Number.isNaN(Number(next))) usage();
        out.trials = Math.max(1, Number(next));
        i++;
        break;
      case "--prompt-label":
        if (!next) usage();
        out.promptLabel = next;
        i++;
        break;
      case "--limit":
        if (!next || Number.isNaN(Number(next))) usage();
        out.limit = Math.max(1, Number(next));
        i++;
        break;
      case "--json":
        out.json = true;
        break;
      case "--help":
      case "-h":
        usage();
        break;
      default:
        console.error(`Unknown argument: ${arg}`);
        usage();
    }
  }
  return out;
}

function tutorLoader(args: Args, apiKey: string, model: string) {
  const tutors = new Map<QuestionType, Promise<Tutor>>();
  return (type: QuestionType): Promise<Tutor> => {
    const existing = tutors.get(type);
    if (existing) {
      return existing;
    }
    const created = loadSystemPrompt(type, { label: args.promptLabel }).then(
      (systemPrompt) => new Tutor({ systemPrompt, model, apiKey }),
    );
    created.catch((error: unknown) => {
      tutors.delete(type);
      console.error(`Loading the ${type} system prompt failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    tutors.set(type, created);
    return created;
  };
}

async function runTrials(
  tutor: Tutor,
  entry: Resolved,
  trials: number,
  sessionId: string,
  failures: Failure[],
): Promise<Trial[]> {
  const out: Trial[] = [];
  for (let i = 0; i < trials; i++) {
    try {
      const result = await tutor.evaluateAnswer(entry.request, {
        sessionId,
        metadata: {
          caseId: entry.id,
          expected: String(entry.expected),
          itemType: entry.type,
          actorId: "run-eval",
          trial: String(i + 1),
        },
      });
      out.push({ rating: result.rating, comment: result.comment });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Trial ${i + 1} of eval case ${entry.id} failed: ${message}`);
      failures.push({ id: entry.id, message });
    }
  }
  return out;
}

function isRegressed(metrics: Metrics, failures: Failure[], skipped: string[]): boolean {
  return (
    failures.length > 0 ||
    skipped.length > 0 ||
    metrics.accuracy < thresholds.minAccuracy ||
    metrics.falsePassRate > thresholds.maxFalsePassRate
  );
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function printReport(
  metrics: Metrics,
  results: CaseResult[],
  failures: Failure[],
  skipped: string[],
  runUrl: string | undefined,
): void {
  console.log(`\nCases ${metrics.cases}  trials ${metrics.trials}`);
  console.log(`Accuracy +-${tolerance}     ${percent(metrics.accuracy)} (threshold ${percent(thresholds.minAccuracy)})`);
  console.log(`Exact match      ${percent(metrics.exactRate)}`);
  console.log(`False-pass rate  ${percent(metrics.falsePassRate)} of ${metrics.failableCases} cases expecting under 5 (threshold ${percent(thresholds.maxFalsePassRate)})`);
  console.log(`Flip rate        ${percent(metrics.flipRate)}`);
  console.log(`Schema validity  ${percent(metrics.schemaValidity)}`);
  console.log(`Mean abs error   ${metrics.meanAbsError.toFixed(2)}`);

  console.log("\ncase                      type      expected  ratings      within  exact  flip  false-pass");
  for (const result of results) {
    const ratings = result.trials.map((trial) => trial.rating).join(",");
    console.log(
      [
        result.id.padEnd(25),
        result.type.padEnd(9),
        String(result.expected).padEnd(9),
        ratings.padEnd(12),
        (result.isWithinTolerance ? "yes" : "no").padEnd(7),
        (result.isExact ? "yes" : "no").padEnd(6),
        (result.isFlipped ? "yes" : "no").padEnd(5),
        result.isFalsePass ? "yes" : "no",
      ].join(" "),
    );
  }

  if (skipped.length > 0) {
    console.log(`\n${skipped.length} case(s) never graded: ${skipped.join(", ")}`);
  }

  if (failures.length > 0) {
    console.log(`\n${failures.length} tutor call(s) failed:`);
    for (const failure of failures) {
      console.log(`  ${failure.id}: ${failure.message}`);
    }
  }

  if (runUrl) {
    console.log(`\nDataset run: ${runUrl}`);
  }
}

async function runExperiment(
  langfuse: LangfuseClient,
  items: DatasetItem[],
  byId: Map<string, Resolved>,
  args: Args,
  apiKey: string,
  model: string,
) {
  const sessionId = `run-eval-${randomUUID()}`;
  const tutorFor = tutorLoader(args, apiKey, model);
  const trialsById = new Map<string, Trial[]>();
  const failures: Failure[] = [];

  const result = await langfuse.experiment.run({
    name: "tutor-grading",
    runName: `tutor-grading-${args.promptLabel}-${new Date().toISOString()}`,
    description: `Tutor grading eval over ${items.length} rated answers, ${args.trials} trial(s) each.`,
    metadata: { promptLabel: args.promptLabel, trials: args.trials, model },
    data: items,
    maxConcurrency,
    task: async (item) => {
      const caseId = caseIdOf(item as DatasetItem);
      const entry = caseId ? byId.get(caseId) : undefined;
      if (!entry) {
        throw new Error(`Dataset item ${(item as DatasetItem).id} has no matching eval case`);
      }
      const tutor = await tutorFor(entry.type);
      const trials = await runTrials(tutor, entry, args.trials, sessionId, failures);
      if (trials.length < args.trials) {
        throw new Error(`Only ${trials.length} of ${args.trials} tutor calls succeeded for eval case ${entry.id}`);
      }
      trialsById.set(entry.id, trials);
      return { score: scoreCase(entry, trials), trials };
    },
    evaluators: [
      (params) => {
        const score = (params.output as { score: CaseResult }).score;
        return Promise.resolve([
          { name: "mean-rating", value: score.aggregate.mean, dataType: "NUMERIC" as const },
          { name: "abs-error", value: score.absError, dataType: "NUMERIC" as const },
          { name: "within-tolerance", value: score.isWithinTolerance ? 1 : 0, dataType: "BOOLEAN" as const },
          { name: "exact-match", value: score.isExact ? 1 : 0, dataType: "BOOLEAN" as const },
          { name: "flipped", value: score.isFlipped ? 1 : 0, dataType: "BOOLEAN" as const },
          { name: "false-pass", value: score.isFalsePass ? 1 : 0, dataType: "BOOLEAN" as const },
        ]);
      },
    ],
  });

  const results = [...byId.values()]
    .map((entry) => {
      const trials = trialsById.get(entry.id);
      return trials ? scoreCase(entry, trials) : null;
    })
    .filter((result): result is CaseResult => result !== null);

  return { results, failures, runUrl: result.datasetRunUrl };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!process.env.OPENAI_API_KEY) {
    console.error("OPENAI_API_KEY is required to run tutor evals.");
    process.exit(1);
  }
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_GRADE_MODEL ?? TUTOR_MODELS.openai.default;

  // Before the experiment starts, so its traces and the tutor generations share one trace tree.
  initializeLangfuseTracing();

  const selected = args.limit ? cases.slice(0, args.limit) : cases;
  const resolved = resolveCases(selected);
  const byId = new Map(resolved.map((entry) => [entry.id, entry]));

  const langfuse = langfuseClient();
  const items = await syncDataset(langfuse, resolved);
  const missing = resolved.length - items.length;
  if (missing > 0) {
    throw new Error(`Only ${items.length} of ${resolved.length} cases reached dataset ${datasetName}`);
  }

  const { results, failures, runUrl } = await runExperiment(
    langfuse,
    items,
    byId,
    args,
    apiKey,
    model,
  );
  const metrics = metricsFor(results);
  const graded = new Set(results.map((result) => result.id));
  const skipped = resolved.map((entry) => entry.id).filter((id) => !graded.has(id));

  if (args.json) {
    console.log(JSON.stringify({ promptLabel: args.promptLabel, model, metrics, results, failures, skipped, runUrl }, null, 2));
  } else {
    printReport(metrics, results, failures, skipped, runUrl);
  }

  const regressed = isRegressed(metrics, failures, skipped);
  if (!args.json) {
    console.error(regressed ? "FAIL" : "PASS");
  }
  process.exitCode = regressed ? 2 : 0;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(shutdownLangfuseTracing);
