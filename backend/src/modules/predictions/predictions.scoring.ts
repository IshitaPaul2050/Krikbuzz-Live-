import type { PredictionBucket } from '../../types/domain.js';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

export const EXACT_MATCH_POINTS = 10;
export const ADJACENT_MATCH_POINTS = 3;
export const MISS_POINTS = 0;

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket
): number {
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actual);
  const diff = Math.abs(predictedIdx - actualIdx);

  if (diff === 0) {
    return EXACT_MATCH_POINTS;
  }
  if (diff === 1) {
    return ADJACENT_MATCH_POINTS;
  }
  return MISS_POINTS;
}
