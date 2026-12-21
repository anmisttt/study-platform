import type { QuestionType } from "@study-platform/shared";
import { aggregateTrials, type Aggregate, type Trial } from "../services/trials.js";
import type { Rating } from "./cases.js";

const minRating = 1;
const maxRating = 5;

// The tutor samples its answer, so a rating one point off the expected one still counts.
export const tolerance = 1;

export type CaseResult = {
  id: string;
  type: QuestionType;
  expected: Rating;
  trials: Trial[];
  invalid: number;
  aggregate: Aggregate;
  within: number;
  isWithinTolerance: boolean;
  isExact: boolean;
  isFlipped: boolean;
  isFalsePass: boolean;
  absError: number;
};

export type Metrics = {
  cases: number;
  trials: number;
  accuracy: number;
  exactRate: number;
  meanAbsError: number;
  schemaValidity: number;
  flipRate: number;
  falsePassRate: number;
  failableCases: number;
};

export function isValidTrial(trial: Trial): boolean {
  return (
    Number.isFinite(trial.rating) &&
    trial.rating >= minRating &&
    trial.rating <= maxRating &&
    typeof trial.comment === "string" &&
    trial.comment.trim().length > 0
  );
}

export function isWithinTolerance(rating: number, expected: Rating): boolean {
  return Math.abs(rating - expected) <= tolerance;
}

function isPassingRating(rating: number): boolean {
  return rating >= maxRating;
}

function share(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

export function scoreCase(
  item: { id: string; type: QuestionType; expected: Rating },
  trials: Trial[],
): CaseResult {
  if (trials.length === 0) {
    throw new Error(`No trials recorded for eval case ${item.id}`);
  }

  const rated = trials.filter(
    (trial) => Number.isFinite(trial.rating) && trial.rating >= minRating && trial.rating <= maxRating,
  );
  const within = rated.filter((trial) => isWithinTolerance(trial.rating, item.expected)).length;
  const exact = rated.filter((trial) => trial.rating === item.expected).length;
  const passes = rated.filter((trial) => isPassingRating(trial.rating)).length;
  const aggregate = aggregateTrials(rated.length === 0 ? trials : rated);

  return {
    id: item.id,
    type: item.type,
    expected: item.expected,
    trials,
    invalid: trials.filter((trial) => !isValidTrial(trial)).length,
    aggregate,
    within,
    isWithinTolerance: within > rated.length / 2,
    isExact: exact > rated.length / 2,
    isFlipped: passes > 0 && passes < rated.length,
    isFalsePass: item.expected < maxRating && aggregate.pass,
    absError: mean(rated.map((trial) => Math.abs(trial.rating - item.expected))),
  };
}

export function metricsFor(results: CaseResult[]): Metrics {
  const trials = results.flatMap((result) => result.trials);
  const failable = results.filter((result) => result.expected < maxRating);

  return {
    cases: results.length,
    trials: trials.length,
    accuracy: share(results.filter((result) => result.isWithinTolerance).length, results.length),
    exactRate: share(results.filter((result) => result.isExact).length, results.length),
    meanAbsError: mean(results.map((result) => result.absError)),
    schemaValidity: share(
      trials.length - results.reduce((total, result) => total + result.invalid, 0),
      trials.length,
    ),
    flipRate: share(results.filter((result) => result.isFlipped).length, results.length),
    falsePassRate: share(
      failable.filter((result) => result.isFalsePass).length,
      failable.length,
    ),
    failableCases: failable.length,
  };
}
