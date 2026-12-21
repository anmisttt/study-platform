import { describe, expect, it } from "vitest";
import type { Rating } from "./cases.js";
import {
  isValidTrial,
  isWithinTolerance,
  metricsFor,
  scoreCase,
  type CaseResult,
} from "./metrics.js";

function trials(...ratings: number[]) {
  return ratings.map((rating) => ({ rating, comment: "comment" }));
}

function score(expected: Rating, ...ratings: number[]): CaseResult {
  return scoreCase({ id: `case-${expected}`, type: "theory", expected }, trials(...ratings));
}

describe("isWithinTolerance", () => {
  it.each([
    [3, 3],
    [4, 3],
    [2, 3],
    [5, 4],
  ] as const)("accepts rating %i against an expected %i", (rating, expected) => {
    expect(isWithinTolerance(rating, expected)).toBe(true);
  });

  it.each([
    [5, 3],
    [1, 3],
    [3, 5],
  ] as const)("rejects rating %i against an expected %i", (rating, expected) => {
    expect(isWithinTolerance(rating, expected)).toBe(false);
  });
});

describe("isValidTrial", () => {
  it("accepts a rating on the scale with a comment", () => {
    expect(isValidTrial({ rating: 3, comment: "fine" })).toBe(true);
  });

  it.each([
    { rating: 7, comment: "off the scale" },
    { rating: Number.NaN, comment: "not a number" },
    { rating: 4, comment: "   " },
  ])("rejects %o", (trial) => {
    expect(isValidTrial(trial)).toBe(false);
  });
});

describe("scoreCase", () => {
  it("counts a case accurate when most trials land within one point", () => {
    const result = score(3, 3, 4, 5);
    expect(result.within).toBe(2);
    expect(result.isWithinTolerance).toBe(true);
    expect(result.isExact).toBe(false);
  });

  it("counts a case inaccurate on an even split", () => {
    expect(score(3, 3, 5).isWithinTolerance).toBe(false);
  });

  it("reports an exact match only when most trials hit the rating", () => {
    expect(score(4, 4, 4, 3).isExact).toBe(true);
    expect(score(4, 4, 3, 3).isExact).toBe(false);
  });

  it("flags trials that disagree about passing", () => {
    expect(score(5, 5, 4).isFlipped).toBe(true);
    expect(score(5, 5, 5).isFlipped).toBe(false);
    expect(score(1, 2, 1).isFlipped).toBe(false);
  });

  it("flags a false pass whenever a case expecting under 5 is graded as passing", () => {
    expect(score(1, 5, 5, 2).isFalsePass).toBe(true);
    expect(score(4, 5, 5, 5).isFalsePass).toBe(true);
    expect(score(1, 5, 2, 2).isFalsePass).toBe(false);
    expect(score(5, 5, 5, 5).isFalsePass).toBe(false);
  });

  it("measures absolute error against the expected rating", () => {
    expect(score(5, 5, 3).absError).toBe(1);
    expect(score(2, 1, 1).absError).toBe(1);
    expect(score(3, 3, 3).absError).toBe(0);
  });

  it("counts trials that break the rating contract", () => {
    const result = scoreCase({ id: "case", type: "theory", expected: 5 }, [
      { rating: 5, comment: "good" },
      { rating: 9, comment: "off the scale" },
    ]);
    expect(result.invalid).toBe(1);
  });

  it("keeps ratings off the scale out of the accuracy counts", () => {
    const result = scoreCase({ id: "case", type: "theory", expected: 1 }, [
      { rating: 0, comment: "below the scale" },
      { rating: 0, comment: "below the scale" },
      { rating: 1, comment: "on the scale" },
    ]);
    expect(result.within).toBe(1);
    expect(result.invalid).toBe(2);
    expect(result.absError).toBe(0);
  });

  it("refuses a case with no trials", () => {
    expect(() => scoreCase({ id: "case", type: "theory", expected: 5 }, [])).toThrow(
      /No trials recorded/,
    );
  });
});

describe("metricsFor", () => {
  it("aggregates shares over cases and trials", () => {
    const metrics = metricsFor([
      score(5, 5, 5),
      score(3, 3, 4),
      score(1, 5, 5),
      score(1, 1, 1),
    ]);

    expect(metrics).toMatchObject({
      cases: 4,
      trials: 8,
      accuracy: 0.75,
      exactRate: 0.5,
      flipRate: 0,
      schemaValidity: 1,
      failableCases: 3,
      falsePassRate: 1 / 3,
    });
  });

  it("reports zero rather than NaN when there is nothing to divide by", () => {
    expect(metricsFor([])).toMatchObject({
      cases: 0,
      trials: 0,
      accuracy: 0,
      exactRate: 0,
      falsePassRate: 0,
      schemaValidity: 0,
      meanAbsError: 0,
    });
    expect(metricsFor([score(5, 5)]).falsePassRate).toBe(0);
  });
});
