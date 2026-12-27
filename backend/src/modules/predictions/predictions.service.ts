import crypto from 'node:crypto';
import { withTransaction, type Database } from '../../db/connection.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  toPredictionDto,
  type LeaderboardEntryDto,
  type PredictionBucket,
  type PredictionDto,
} from '../../types/domain.js';
import type { BallRecordedEvent } from '../matches/events.js';
import type { MatchesRepository } from '../matches/matches.repository.js';
import type { PredictionsRepository } from './predictions.repository.js';
import type { CreatePredictionInput } from './predictions.schema.js';
import { runsToBucket, scorePredictionBucket } from './predictions.scoring.js';

export interface OverLockedNotification {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  lockedCount: number;
}

export interface OverScoredNotification {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
  scoredCount: number;
  leaderboard: LeaderboardEntryDto[];
}

export interface BallProcessingResult {
  locked?: OverLockedNotification;
  scored?: OverScoredNotification;
}

export class PredictionsService {
  constructor(
    private readonly db: Database,
    private readonly matchesRepository: MatchesRepository,
    private readonly predictionsRepository: PredictionsRepository
  ) {}

  placePrediction(
    matchId: string,
    userId: string,
    input: CreatePredictionInput
  ): PredictionDto {
    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }

    const innings = input.innings as 1 | 2;
    const over = input.over;

    if (over >= match.overs_limit) {
      throw new AppError(
        400,
        'INVALID_OVER',
        `Over must be between 0 and ${match.overs_limit - 1} for this match`
      );
    }

    const cycle = match.status === 'completed' ? match.loop_count + 2 : match.loop_count + 1;

    // A completed match is about to loop into a brand-new cycle (cycle = loop_count + 2),
    // where innings 1 over 0..N-1 are all open again.
    if (match.status !== 'completed') {
      if (match.current_innings > innings) {
        throw new AppError(409, 'OVER_LOCKED', `Innings ${innings} has already ended`);
      }

      if (match.current_innings === innings) {
        const alreadyStarted = this.predictionsRepository.hasAnyBallInOver(
          matchId,
          cycle,
          innings,
          over
        );
        if (alreadyStarted) {
          throw new AppError(
            409,
            'OVER_LOCKED',
            `Predictions for innings ${innings}, over ${over} are locked because the over has already started`
          );
        }
      }
    }

    try {
      const record = this.predictionsRepository.create({
        id: crypto.randomUUID(),
        matchId,
        cycle,
        userId,
        innings,
        overNumber: over,
        bucket: input.bucket,
      });
      return toPredictionDto(record);
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
        throw new AppError(
          409,
          'DUPLICATE_PREDICTION',
          `You already submitted a prediction for innings ${innings}, over ${over}`
        );
      }
      throw error;
    }
  }

  getMyPredictions(matchId: string, userId: string): PredictionDto[] {
    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }
    return this.predictionsRepository
      .findByUserForMatch(matchId, userId)
      .map(toPredictionDto);
  }

  getLeaderboard(matchId: string): LeaderboardEntryDto[] {
    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }
    return this.predictionsRepository.getLeaderboard(matchId);
  }

  /**
   * Called whenever a ball is recorded:
   *  1. Locks pending predictions for that (cycle, innings, over) as soon as the over starts.
   *  2. Scores predictions when the over completes (6th legal ball) or innings ends early.
   */
  handleBallRecorded(event: BallRecordedEvent): BallProcessingResult {
    const { matchId, ball, inningsEnded } = event;
    const result: BallProcessingResult = {};

    const lockedCount = this.predictionsRepository.lockPendingForOver(
      matchId,
      ball.cycle,
      ball.innings,
      ball.over
    );
    if (lockedCount > 0) {
      result.locked = {
        matchId,
        cycle: ball.cycle,
        innings: ball.innings,
        over: ball.over,
        lockedCount,
      };
    }

    const overCompleted = ball.isLegal && ball.score.legalBalls % 6 === 0;
    if (!overCompleted && !inningsEnded) {
      return result;
    }

    const scoredCount = withTransaction(this.db, () => {
      const pending = this.predictionsRepository.findUnscoredForOver(
        matchId,
        ball.cycle,
        ball.innings,
        ball.over
      );
      if (pending.length === 0) {
        return 0;
      }
      const actualRuns = this.predictionsRepository.sumOverRuns(
        matchId,
        ball.cycle,
        ball.innings,
        ball.over
      );
      const actualBucket = runsToBucket(actualRuns);

      for (const pred of pending) {
        const points = scorePredictionBucket(pred.bucket, actualBucket);
        this.predictionsRepository.markScored(pred.id, actualRuns, actualBucket, points);
      }
      return pending.length;
    });

    if (scoredCount > 0 || overCompleted || inningsEnded) {
      const actualRuns = this.predictionsRepository.sumOverRuns(
        matchId,
        ball.cycle,
        ball.innings,
        ball.over
      );
      result.scored = {
        matchId,
        cycle: ball.cycle,
        innings: ball.innings,
        over: ball.over,
        actualRuns,
        actualBucket: runsToBucket(actualRuns),
        scoredCount,
        leaderboard: this.predictionsRepository.getLeaderboard(matchId),
      };
    }

    return result;
  }
}
