import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { LangfuseClient } from "@langfuse/client";
import type { PracticeItem, QuestionType, TheoryItem } from "@study-platform/shared";
import { getChapterById } from "../chapters.js";
import { tutorEvaluationRequestForItem, type TutorEvaluationRequest } from "../prompts/user-prompt.js";
import type { EvalCase, Rating } from "./cases.js";

// @langfuse/core owns DatasetItem and is only a transitive dependency, so read it off the client.
export type DatasetItem = Awaited<ReturnType<LangfuseClient["dataset"]["get"]>>["items"][number];

export const datasetName = "tutor-grading";

export type Resolved = {
  id: string;
  type: QuestionType;
  expected: Rating;
  note: string;
  request: TutorEvaluationRequest;
};

function sourceItem(evalCase: EvalCase): TheoryItem | PracticeItem {
  const { chapter: chapterId, type, index } = evalCase.src;
  const chapter = getChapterById(chapterId);
  if (!chapter) {
    throw new Error(`Eval case ${evalCase.id} points at unknown chapter ${chapterId}`);
  }
  const item = type === "theory" ? chapter.theory[index] : chapter.practice[index];
  if (!item) {
    throw new Error(
      `Eval case ${evalCase.id} points at missing ${type}[${index}] in chapter ${chapterId}`,
    );
  }
  return item;
}

function storedAnswer(evalCase: EvalCase, source: TheoryItem | PracticeItem): string {
  if (!evalCase.answerFile) {
    return source.answer;
  }
  const file = path.join(import.meta.dirname, "answers", evalCase.answerFile);
  if (!existsSync(file)) {
    throw new Error(`Eval case ${evalCase.id} points at missing answer file ${evalCase.answerFile}`);
  }
  return readFileSync(file, "utf8").trim();
}

export function resolveCases(list: EvalCase[]): Resolved[] {
  return list.map((evalCase) => {
    const source = sourceItem(evalCase);
    if (evalCase.answer !== undefined && evalCase.answerFile !== undefined) {
      throw new Error(`Eval case ${evalCase.id} sets both answer and answerFile`);
    }
    const request = tutorEvaluationRequestForItem(
      evalCase.answer ?? storedAnswer(evalCase, source),
      source,
    );
    if (request.itemType !== evalCase.src.type) {
      throw new Error(
        `Eval case ${evalCase.id} is declared ${evalCase.src.type} but resolves to ${request.itemType}`,
      );
    }
    return {
      id: evalCase.id,
      type: request.itemType,
      expected: evalCase.expected,
      note: evalCase.note,
      request,
    };
  });
}

function itemId(id: string): string {
  return `${datasetName}-${id}`;
}

async function isExistingDataset(langfuse: LangfuseClient, name: string): Promise<boolean> {
  const limit = 100;
  for (let page = 1; ; page++) {
    const { data, meta } = await langfuse.api.datasets.list({ page, limit });
    if (data.some((dataset) => dataset.name === name)) {
      return true;
    }
    if (page >= meta.totalPages) {
      return false;
    }
  }
}

/** Upserts one item per case, so a run always grades current chapter content. */
export async function syncDataset(
  langfuse: LangfuseClient,
  resolved: Resolved[],
): Promise<DatasetItem[]> {
  if (!(await isExistingDataset(langfuse, datasetName))) {
    await langfuse.api.datasets.create({
      name: datasetName,
      description: "Tutor answers with the rating each one deserves, for offline grading evals.",
    });
  }

  await Promise.all(
    resolved.map((entry) =>
      langfuse.dataset.createItem({
        datasetName,
        id: itemId(entry.id),
        input: {
          caseId: entry.id,
          itemType: entry.type,
          question: entry.request.question,
          userResponse: entry.request.userResponse,
          referenceAnswer: entry.request.referenceAnswer,
        },
        expectedOutput: { expected: entry.expected, note: entry.note },
        metadata: { caseId: entry.id, expected: entry.expected, itemType: entry.type },
      }),
    ),
  );

  const dataset = await langfuse.dataset.get(datasetName);
  const byId = new Map(dataset.items.map((item) => [item.id, item]));
  return resolved
    .map((entry) => byId.get(itemId(entry.id)))
    .filter((item): item is DatasetItem => item !== undefined);
}

export function caseIdOf(item: DatasetItem): string | null {
  const metadata = item.metadata;
  if (metadata && typeof metadata === "object" && "caseId" in metadata) {
    const caseId = (metadata as { caseId: unknown }).caseId;
    return typeof caseId === "string" ? caseId : null;
  }
  return null;
}
