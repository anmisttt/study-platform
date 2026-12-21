import { describe, expect, it } from "vitest";
import { aggregateTrials } from "./trials.js";

function trials(...ratings: number[]) {
  return ratings.map((rating) => ({ rating, comment: "comment" }));
}

describe("aggregateTrials", () => {
  it("passes when a strict majority of trials reach 5", () => {
    expect(aggregateTrials(trials(5, 5, 3))).toEqual({
      mean: 13 / 3,
      min: 3,
      max: 5,
      majorityGte5: true,
      pass: true,
    });
  });

  it("fails an even split, since a majority must be strict", () => {
    const aggregate = aggregateTrials(trials(5, 2));
    expect(aggregate.majorityGte5).toBe(false);
    expect(aggregate.pass).toBe(false);
  });

  it("refuses an empty list rather than reporting NaN", () => {
    expect(() => aggregateTrials([])).toThrow(/at least one trial/);
  });

  it("reports the spread of a single trial", () => {
    expect(aggregateTrials(trials(4))).toEqual({
      mean: 4,
      min: 4,
      max: 4,
      majorityGte5: false,
      pass: false,
    });
  });
});
