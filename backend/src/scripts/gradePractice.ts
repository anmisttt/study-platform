import fs from "fs";
import path from "path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import dotenv from "dotenv";
import { TUTOR_MODELS, type PracticeItem } from "@study-platform/shared";
import { chapters, getChapterById } from "../chapters.js";
import { shutdownLangfuseTracing } from "../observability/langfuse.js";
import { loadSystemPrompt } from "../prompts/loadSystemPrompt.js";
import { tutorEvaluationRequestForItem } from "../prompts/user-prompt.js";
import { Tutor } from "../services/tutor.js";

dotenv.config({ path: path.join(import.meta.dirname, "../../.env") });
dotenv.config({ path: path.join(homedir(), ".env") });

type Trial = { rating: number; comment: string };
type PracticeBrief = Pick<PracticeItem, "task" | "question" | "answer">;

type Aggregate = {
  mean: number;
  min: number;
  max: number;
  majorityGte5: boolean;
  pass: boolean;
};

function usage(): never {
  console.error(`Usage:
  npm run grade-practice -- --list
  npm run grade-practice -- --chapter <id> --index <n> --dump-brief
  npm run grade-practice -- --chapter <id> --index <n> --answer-file <path> [--trials N]

Options:
  --trials N     Tutor evaluations to run (default: 3). Pass = majority of trials >= 5.
  --json         Print machine-readable JSON only.
`);
  process.exit(1);
}

function parseArgs(argv: string[]) {
  const out: {
    list?: boolean;
    chapter?: string;
    index?: number;
    answerFile?: string;
    dumpBrief?: boolean;
    trials: number;
    json?: boolean;
  } = { trials: 3 };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--list":
        out.list = true;
        break;
      case "--chapter":
        if (!next) usage();
        out.chapter = next;
        i++;
        break;
      case "--index":
        if (!next || Number.isNaN(Number(next))) usage();
        out.index = Number(next);
        i++;
        break;
      case "--answer-file":
        if (!next) usage();
        out.answerFile = next;
        i++;
        break;
      case "--dump-brief":
        out.dumpBrief = true;
        break;
      case "--trials":
        if (!next || Number.isNaN(Number(next))) usage();
        out.trials = Math.max(1, Number(next));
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

function aggregateTrials(trials: Trial[]): Aggregate {
  const ratings = trials.map((t) => t.rating);
  const mean = ratings.reduce((a, b) => a + b, 0) / ratings.length;
  const min = Math.min(...ratings);
  const max = Math.max(...ratings);
  const gte5 = ratings.filter((r) => r >= 5).length;
  const majorityGte5 = gte5 > ratings.length / 2;
  return { mean, min, max, majorityGte5, pass: majorityGte5 };
}

async function runTrials(
  tutor: Tutor,
  item: PracticeBrief,
  answer: string,
  trials: number,
  sessionId: string,
  traceMetadata: Record<string, string>,
): Promise<Trial[]> {
  const results: Trial[] = [];
  for (let i = 0; i < trials; i++) {
    const request = tutorEvaluationRequestForItem(answer, item);
    const result = await tutor.evaluateAnswer(request, {
      sessionId,
      metadata: {
        ...traceMetadata,
        trial: String(i + 1),
      },
    });
    results.push({ rating: result.rating, comment: result.comment });
  }
  return results;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.list) {
    const payload = chapters.map((c) => ({
      id: c.id,
      number: c.number,
      name: c.name,
      practiceCount: c.practice.length,
      practice: c.practice.map((p, index) => ({
        index,
        task: p.task,
        question: p.question.slice(0, 80),
      })),
    }));
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  if (args.chapter === undefined || args.index === undefined) usage();

  const chapter = getChapterById(args.chapter);
  if (!chapter) {
    console.error(`Chapter not found: ${args.chapter}`);
    console.error(`Known ids: ${chapters.map((c) => c.id).join(", ")}`);
    process.exit(1);
  }

  const item = chapter.practice[args.index];
  if (!item) {
    console.error(`Practice index ${args.index} out of range (0..${chapter.practice.length - 1})`);
    process.exit(1);
  }

  if (args.dumpBrief) {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const brief = {
      chapterId: chapter.id,
      practiceIndex: args.index,
      task: item.task,
      question: item.question,
      workdirHint: path.join(
        repoRoot,
        ".practice-validation",
        chapter.id,
        `q${args.index}`,
      ),
    };
    console.log(JSON.stringify(brief, null, 2));
    return;
  }

  if (!args.answerFile) usage();

  if (!process.env.OPENAI_API_KEY) {
    console.error("OPENAI_API_KEY is required to grade practice answers.");
    process.exit(1);
  }

  const tutor = new Tutor({
    systemPrompt: await loadSystemPrompt("practice"),
    model: process.env.OPENAI_GRADE_MODEL ?? TUTOR_MODELS.openai.default,
    apiKey: process.env.OPENAI_API_KEY,
    temperature: 1,
  });

  const report: {
    chapterId: string;
    practiceIndex: number;
    task: string;
    trials: number;
    blind: { answerSource: string; trials: Trial[]; aggregate: Aggregate } | null;
    pass: boolean;
  } = {
    chapterId: chapter.id,
    practiceIndex: args.index,
    task: item.task,
    trials: args.trials,
    blind: null,
    pass: true,
  };

  if (args.answerFile) {
    const answerPath = path.resolve(args.answerFile);
    const answer = fs.readFileSync(answerPath, "utf8");
    const trials = await runTrials(
      tutor,
      item,
      answer,
      args.trials,
      `grade-practice-${randomUUID()}`,
      {
        chapterId: chapter.id,
        questionId: `practice-${args.index + 1}`,
        actorId: "grade-practice",
      },
    );
    const agg = aggregateTrials(trials);
    report.blind = { answerSource: answerPath, trials, aggregate: agg };
    report.pass = report.pass && agg.pass;
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
    console.error(report.pass ? "PASS" : "FAIL");
  }

  process.exitCode = report.pass ? 0 : 2;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
}).finally(shutdownLangfuseTracing);
