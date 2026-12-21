export type Trial = { rating: number; comment: string };

export type Aggregate = {
  mean: number;
  min: number;
  max: number;
  majorityGte5: boolean;
  pass: boolean;
};

export function aggregateTrials(trials: Trial[]): Aggregate {
  if (trials.length === 0) {
    throw new Error("aggregateTrials needs at least one trial");
  }
  const ratings = trials.map((t) => t.rating);
  const mean = ratings.reduce((a, b) => a + b, 0) / ratings.length;
  const min = Math.min(...ratings);
  const max = Math.max(...ratings);
  const gte5 = ratings.filter((r) => r >= 5).length;
  const majorityGte5 = gte5 > ratings.length / 2;
  return { mean, min, max, majorityGte5, pass: majorityGte5 };
}
