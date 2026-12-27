import type http from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { toBallDto, toMatchDto, type BallDto, type LeaderboardEntryDto } from '../../types/domain.js';
import type { BallRecordedEvent } from '../matches/events.js';
import type { MatchesRepository } from '../matches/matches.repository.js';
import { computeScorecard } from '../matches/scorecard.js';
import type {
  OverLockedNotification,
  OverScoredNotification,
} from '../predictions/predictions.service.js';
import { LocalPubSub, type RealtimePubSub } from './pubsub.js';

export interface WsBallMessage {
  type: 'ball';
  seq: number;
  matchId: string;
  ball: BallDto;
  score: BallDto['score'];
  scorecard: BallRecordedEvent['scorecard'];
  inningsEnded: boolean;
  matchReset: boolean;
}

interface ClientState {
  socket: WebSocket;
  matchId: string;
  isAlive: boolean;
  mode: 'replaying' | 'live';
  lastSentSeq: number;
  pendingLive: Array<{ seq: number; serialized: string }>;
}

export interface WebSocketHubOptions {
  heartbeatMs?: number;
  pubsub?: RealtimePubSub;
  path?: string;
}

export class WebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly pubsub: RealtimePubSub;
  private readonly path: string;
  private readonly heartbeatMs: number;
  private readonly clientsByMatch = new Map<string, Set<ClientState>>();
  private readonly unsubByMatch = new Map<string, () => void>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    server: http.Server,
    private readonly matchesRepository: MatchesRepository,
    options: WebSocketHubOptions = {}
  ) {
    this.path = options.path ?? '/ws';
    this.heartbeatMs = options.heartbeatMs ?? 30000;
    this.pubsub = options.pubsub ?? new LocalPubSub();

    this.wss = new WebSocketServer({
      server,
      path: this.path,
    });

    this.wss.on('connection', (socket, req) => {
      this.handleConnection(socket, req);
    });

    this.startHeartbeat();
  }

  getClientCount(matchId?: string): number {
    if (matchId) {
      return this.clientsByMatch.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.clientsByMatch.values()) {
      total += set.size;
    }
    return total;
  }

  getPubSubMode(): RealtimePubSub['mode'] {
    return this.pubsub.mode;
  }

  broadcastBall(event: BallRecordedEvent): void {
    const message: WsBallMessage = {
      type: 'ball',
      seq: event.ball.seq,
      matchId: event.matchId,
      ball: event.ball,
      score: event.ball.score,
      scorecard: event.scorecard,
      inningsEnded: event.inningsEnded,
      matchReset: event.matchReset,
    };
    const serialized = JSON.stringify(message);
    void this.pubsub.publish(this.channelName(event.matchId), serialized);
  }

  broadcastPredictionLocked(notification: OverLockedNotification): void {
    const serialized = JSON.stringify({
      type: 'prediction_locked',
      matchId: notification.matchId,
      cycle: notification.cycle,
      innings: notification.innings,
      over: notification.over,
      lockedCount: notification.lockedCount,
    });
    void this.pubsub.publish(this.channelName(notification.matchId), serialized);
  }

  broadcastLeaderboard(matchId: string, leaderboard: LeaderboardEntryDto[], scored?: OverScoredNotification): void {
    const serialized = JSON.stringify({
      type: 'leaderboard',
      matchId,
      leaderboard,
      ...(scored
        ? {
            scored: {
              cycle: scored.cycle,
              innings: scored.innings,
              over: scored.over,
              actualRuns: scored.actualRuns,
              actualBucket: scored.actualBucket,
              scoredCount: scored.scoredCount,
            },
          }
        : {}),
    });
    void this.pubsub.publish(this.channelName(matchId), serialized);
  }

  broadcastRaw(matchId: string, payload: Record<string, unknown>): void {
    void this.pubsub.publish(this.channelName(matchId), JSON.stringify(payload));
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const unsub of this.unsubByMatch.values()) {
      unsub();
    }
    this.unsubByMatch.clear();
    this.clientsByMatch.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    await this.pubsub.close();
  }

  private channelName(matchId: string): string {
    return `match:${matchId}`;
  }

  private handleConnection(socket: WebSocket, req: http.IncomingMessage): void {
    const url = new URL(req.url ?? this.path, 'http://localhost');
    const matchId = url.searchParams.get('matchId')?.trim() || '';
    const sinceParam = url.searchParams.get('since');

    if (!matchId) {
      this.sendSafe(socket, JSON.stringify({ type: 'error', message: 'matchId query parameter is required' }));
      socket.close(1008, 'Missing matchId');
      return;
    }

    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      this.sendSafe(socket, JSON.stringify({ type: 'error', message: `Match '${matchId}' not found` }));
      socket.close(1008, 'Match not found');
      return;
    }

    let hasSince = false;
    let sinceSeq = match.last_seq;
    if (sinceParam !== null && sinceParam.trim() !== '') {
      const parsed = Number(sinceParam);
      if (!Number.isInteger(parsed) || parsed < 0) {
        this.sendSafe(
          socket,
          JSON.stringify({ type: 'error', message: 'since query parameter must be a non-negative integer' })
        );
        socket.close(1008, 'Invalid since');
        return;
      }
      hasSince = true;
      sinceSeq = parsed;
    }

    // Register client in `replaying` mode BEFORE reading SQLite so any live balls arriving
    // during replay are buffered instead of dropped or delivered out of order.
    const client: ClientState = {
      socket,
      matchId,
      isAlive: true,
      mode: hasSince ? 'replaying' : 'live',
      lastSentSeq: sinceSeq,
      pendingLive: [],
    };

    this.addClient(client);

    socket.on('pong', () => {
      client.isAlive = true;
    });

    socket.on('message', (data) => {
      this.handleClientMessage(client, data.toString());
    });

    socket.on('close', () => {
      this.removeClient(client);
    });

    socket.on('error', () => {
      this.removeClient(client);
    });

    // Send initial scorecard snapshot so UI paints immediately.
    const cycleBalls = this.matchesRepository.getBallsForCycle(matchId, match.loop_count + 1);
    const snapshot = computeScorecard(match, cycleBalls);
    this.sendSafe(
      socket,
      JSON.stringify({
        type: 'snapshot',
        matchId,
        lastSeq: match.last_seq,
        match: toMatchDto(match),
        scorecard: snapshot,
      })
    );

    if (hasSince) {
      this.replayAndPromoteToLive(client, match, sinceSeq, snapshot);
    }
  }

  private replayAndPromoteToLive(
    client: ClientState,
    matchSnapshot: NonNullable<ReturnType<MatchesRepository['findById']>>,
    sinceSeq: number,
    snapshotScorecard: BallRecordedEvent['scorecard']
  ): void {
    const missedBalls = this.matchesRepository.getBallsSince(client.matchId, sinceSeq);
    const cycleBallsCache = new Map<number, ReturnType<MatchesRepository['getBallsForCycle']>>();
    let replayedCount = 0;

    for (const ballRecord of missedBalls) {
      if (client.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (ballRecord.seq <= client.lastSentSeq) {
        continue;
      }
      let cycleBalls = cycleBallsCache.get(ballRecord.cycle);
      if (!cycleBalls) {
        cycleBalls = this.matchesRepository.getBallsForCycle(client.matchId, ballRecord.cycle);
        cycleBallsCache.set(ballRecord.cycle, cycleBalls);
      }

      const ballDto = toBallDto(ballRecord);
      const isLatestCycle = ballRecord.cycle === matchSnapshot.loop_count + 1;
      const ballScorecard = isLatestCycle
        ? computeScorecard(
            {
              ...matchSnapshot,
              current_innings: ballDto.innings,
              last_seq: ballDto.seq,
            },
            cycleBalls.filter((b) => b.seq <= ballDto.seq)
          )
        : snapshotScorecard;

      const payload: WsBallMessage = {
        type: 'ball',
        seq: ballDto.seq,
        matchId: client.matchId,
        ball: ballDto,
        score: ballDto.score,
        scorecard: ballScorecard,
        inningsEnded: false,
        matchReset: false,
      };
      this.sendSafe(client.socket, JSON.stringify(payload));
      client.lastSentSeq = ballDto.seq;
      replayedCount += 1;
    }

    // Drain any live messages that raced while we were reading/sending replay balls.
    client.pendingLive.sort((a, b) => a.seq - b.seq);
    for (const item of client.pendingLive) {
      if (client.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (item.seq <= client.lastSentSeq) {
        continue;
      }
      this.sendSafe(client.socket, item.serialized);
      client.lastSentSeq = item.seq;
    }
    client.pendingLive = [];
    client.mode = 'live';

    this.sendSafe(
      client.socket,
      JSON.stringify({
        type: 'replay_complete',
        matchId: client.matchId,
        lastSeq: client.lastSentSeq,
        replayedCount,
      })
    );
  }

  private handleClientMessage(client: ClientState, raw: string): void {
    try {
      const parsed = JSON.parse(raw) as { type?: string };
      if (parsed.type === 'ping') {
        this.sendSafe(client.socket, JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    } catch {
      // Ignore non-JSON control frames cleanly.
    }
  }

  private addClient(client: ClientState): void {
    let group = this.clientsByMatch.get(client.matchId);
    if (!group) {
      group = new Set();
      this.clientsByMatch.set(client.matchId, group);
      const unsub = this.pubsub.subscribe(this.channelName(client.matchId), (serialized) => {
        this.dispatchToMatchClients(client.matchId, serialized);
      });
      this.unsubByMatch.set(client.matchId, unsub);
    }
    group.add(client);
  }

  private removeClient(client: ClientState): void {
    const group = this.clientsByMatch.get(client.matchId);
    if (!group) {
      return;
    }
    group.delete(client);
    if (group.size === 0) {
      this.clientsByMatch.delete(client.matchId);
      const unsub = this.unsubByMatch.get(client.matchId);
      if (unsub) {
        unsub();
        this.unsubByMatch.delete(client.matchId);
      }
    }
  }

  private dispatchToMatchClients(matchId: string, serialized: string): void {
    const group = this.clientsByMatch.get(matchId);
    if (!group || group.size === 0) {
      return;
    }

    let ballSeq: number | null = null;
    if (serialized.includes('"type":"ball"')) {
      try {
        const parsed = JSON.parse(serialized) as { type?: string; seq?: number };
        if (parsed.type === 'ball' && typeof parsed.seq === 'number') {
          ballSeq = parsed.seq;
        }
      } catch {
        ballSeq = null;
      }
    }

    for (const client of group) {
      if (client.socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (ballSeq !== null) {
        if (client.mode === 'replaying') {
          client.pendingLive.push({ seq: ballSeq, serialized });
          continue;
        }
        if (ballSeq <= client.lastSentSeq) {
          continue;
        }
        this.sendSafe(client.socket, serialized);
        client.lastSentSeq = ballSeq;
      } else {
        this.sendSafe(client.socket, serialized);
      }
    }
  }

  private sendSafe(socket: WebSocket, data: string): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(data);
    }
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      for (const group of this.clientsByMatch.values()) {
        for (const client of group) {
          if (!client.isAlive) {
            this.removeClient(client);
            client.socket.terminate();
            continue;
          }
          client.isAlive = false;
          if (client.socket.readyState === WebSocket.OPEN) {
            client.socket.ping();
          }
        }
      }
    }, this.heartbeatMs);
    this.heartbeatTimer.unref();
  }
}
