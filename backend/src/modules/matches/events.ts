import { EventEmitter } from 'node:events';
import type { BallDto, MatchDto, ScorecardDto } from '../../types/domain.js';

export interface BallRecordedEvent {
  matchId: string;
  ball: BallDto;
  match: MatchDto;
  scorecard: ScorecardDto;
  inningsEnded: boolean;
  matchReset: boolean;
}

export class MatchEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // Allow many concurrent WebSocket listeners without Node warnings.
    this.emitter.setMaxListeners(0);
  }

  emitBall(event: BallRecordedEvent): void {
    this.emitter.emit('ball', event);
    this.emitter.emit(`ball:${event.matchId}`, event);
  }

  onBall(listener: (event: BallRecordedEvent) => void): () => void {
    this.emitter.on('ball', listener);
    return () => this.emitter.off('ball', listener);
  }

  onMatchBall(matchId: string, listener: (event: BallRecordedEvent) => void): () => void {
    const channel = `ball:${matchId}`;
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }
}
