import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type {
  BallDto,
  ChatMessageDto,
  ConnectionStatus,
  InningsSummaryDto,
  LeaderboardEntryDto,
  MatchDto,
  ScorecardDto,
} from '../types';

interface CachedSnapshot {
  match: MatchDto;
  scorecard: ScorecardDto;
  balls: BallDto[];
  lastSeq: number;
  cachedAt: string;
}

function getCacheKey(matchId: string): string {
  return `krikbuzz_cache_${matchId}`;
}

function loadCache(matchId: string): CachedSnapshot | null {
  try {
    const raw = localStorage.getItem(getCacheKey(matchId));
    return raw ? (JSON.parse(raw) as CachedSnapshot) : null;
  } catch {
    return null;
  }
}

function saveCache(matchId: string, snapshot: CachedSnapshot): void {
  try {
    localStorage.setItem(getCacheKey(matchId), JSON.stringify(snapshot));
  } catch {
    // Ignore storage limits.
  }
}

function buildWsUrl(matchId: string, sinceSeq?: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}`;
  if (sinceSeq !== undefined && sinceSeq >= 0) {
    return `${base}&since=${sinceSeq}`;
  }
  return base;
}

export interface UseLiveMatchResult {
  match: MatchDto | null;
  scorecard: ScorecardDto | null;
  balls: BallDto[];
  leaderboard: LeaderboardEntryDto[];
  chatMessages: ChatMessageDto[];
  summaries: InningsSummaryDto[];
  lastSeq: number;
  loading: boolean;
  error: string | null;
  isFromCache: boolean;
  connectionStatus: ConnectionStatus;
  replayedCount: number;
  lastBallFlash: BallDto | null;
  retry: () => void;
  setLeaderboard: React.Dispatch<React.SetStateAction<LeaderboardEntryDto[]>>;
  appendChatLocal: (msg: ChatMessageDto) => void;
}

export function useLiveMatch(
  matchId: string,
  wicketNotificationsEnabled: boolean
): UseLiveMatchResult {
  const [match, setMatch] = useState<MatchDto | null>(null);
  const [scorecard, setScorecard] = useState<ScorecardDto | null>(null);
  const [balls, setBalls] = useState<BallDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryDto[]>([]);
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isFromCache, setIsFromCache] = useState<boolean>(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [replayedCount, setReplayedCount] = useState<number>(0);
  const [lastBallFlash, setLastBallFlash] = useState<BallDto | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const lastSeqRef = useRef<number>(0);
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const notifEnabledRef = useRef<boolean>(wicketNotificationsEnabled);
  notifEnabledRef.current = wicketNotificationsEnabled;

  const mergeBall = useCallback((incoming: BallDto, isLiveEvent: boolean) => {
    if (seenSeqsRef.current.has(incoming.seq)) {
      return false;
    }
    seenSeqsRef.current.add(incoming.seq);
    if (incoming.seq > lastSeqRef.current) {
      lastSeqRef.current = incoming.seq;
      setLastSeq(incoming.seq);
    }

    setBalls((prev) => {
      const next = [...prev, incoming].sort((a, b) => a.seq - b.seq);
      return next.slice(-150);
    });

    if (isLiveEvent) {
      setLastBallFlash(incoming);
      if (
        incoming.isWicket &&
        notifEnabledRef.current &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        new Notification('WICKET! — Krikbuzz Live', {
          body: `${incoming.dismissedBatter ?? incoming.batter} (${incoming.wicketType ?? 'out'}) b ${incoming.bowler} — ${incoming.score.runs}/${incoming.score.wickets} (${incoming.score.overs})`,
          icon: '/icon.svg',
          tag: `wicket-${incoming.seq}`,
        });
      }
    }
    return true;
  }, []);

  const appendChatLocal = useCallback((msg: ChatMessageDto) => {
    if (seenChatIdsRef.current.has(msg.id)) {
      return;
    }
    seenChatIdsRef.current.add(msg.id);
    setChatMessages((prev) => [...prev.slice(-100), msg]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    async function bootstrap() {
      setLoading(true);
      setError(null);

      try {
        const [matchRes, ballsRes, lbRes, chatRes, sumRes] = await Promise.all([
          api.getMatch(matchId),
          api.getBalls(matchId, 0),
          api.getLeaderboard(matchId),
          api.getChat(matchId, 60),
          api.getSummaries(matchId),
        ]);

        if (cancelled) return;

        seenSeqsRef.current = new Set(ballsRes.balls.map((b) => b.seq));
        seenChatIdsRef.current = new Set(chatRes.messages.map((m) => m.id));
        const maxSeq = ballsRes.lastSeq ?? matchRes.scorecard.lastSeq ?? 0;
        lastSeqRef.current = maxSeq;

        setMatch(matchRes.match);
        setScorecard(matchRes.scorecard);
        setBalls(ballsRes.balls.slice(-150));
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);
        setSummaries(sumRes.summaries);
        setLastSeq(maxSeq);
        setIsFromCache(false);
        setLoading(false);

        saveCache(matchId, {
          match: matchRes.match,
          scorecard: matchRes.scorecard,
          balls: ballsRes.balls.slice(-40),
          lastSeq: maxSeq,
          cachedAt: new Date().toISOString(),
        });

        connectSocket(maxSeq);
      } catch (err) {
        if (cancelled) return;
        const cached = loadCache(matchId);
        if (cached) {
          setMatch(cached.match);
          setScorecard(cached.scorecard);
          setBalls(cached.balls);
          setLastSeq(cached.lastSeq);
          lastSeqRef.current = cached.lastSeq;
          setIsFromCache(true);
          setConnectionStatus('offline');
          setError('You are offline — showing the last cached scorecard.');
        } else {
          setError(err instanceof Error ? err.message : 'Unable to load match data.');
          setConnectionStatus('offline');
        }
        setLoading(false);
        scheduleReconnect();
      }
    }

    function scheduleReconnect() {
      if (cancelled) return;
      reconnectAttempt += 1;
      const delay = Math.min(8000, 500 * Math.pow(2, reconnectAttempt - 1));
      setConnectionStatus(navigator.onLine ? 'reconnecting' : 'offline');
      reconnectTimer = window.setTimeout(() => {
        if (!cancelled) {
          connectSocket(lastSeqRef.current);
        }
      }, delay);
    }

    function connectSocket(sinceSeq: number) {
      if (cancelled) return;
      setConnectionStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

      ws = new WebSocket(buildWsUrl(matchId, sinceSeq));

      ws.onopen = () => {
        if (cancelled) return;
        reconnectAttempt = 0;
        setConnectionStatus('live');
        setError(null);
        setIsFromCache(false);
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(event.data as string) as Record<string, unknown>;
          const type = msg.type;

          if (type === 'snapshot') {
            const snapScorecard = msg.scorecard as ScorecardDto;
            const snapMatch = msg.match as MatchDto;
            setMatch(snapMatch);
            setScorecard(snapScorecard);
            return;
          }

          if (type === 'ball') {
            const ball = msg.ball as BallDto;
            const sc = msg.scorecard as ScorecardDto;
            mergeBall(ball, true);
            setScorecard(sc);
            setMatch((prev) =>
              prev
                ? {
                    ...prev,
                    status: sc.status,
                    currentInnings: sc.currentInnings,
                    targetRuns: sc.targetRuns,
                    winner: sc.winner,
                    lastSeq: Math.max(prev.lastSeq, ball.seq),
                    cycle: sc.cycle,
                    battingTeam: sc.current.battingTeam,
                    bowlingTeam: sc.current.bowlingTeam,
                  }
                : prev
            );
            return;
          }

          if (type === 'replay_complete') {
            const count = Number(msg.replayedCount ?? 0);
            if (count > 0) {
              setReplayedCount(count);
              window.setTimeout(() => setReplayedCount(0), 4000);
            }
            return;
          }

          if (type === 'commentary') {
            const seq = Number(msg.seq);
            const commentary = String(msg.commentary ?? '');
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === seq ? { ...b, commentary, commentaryStatus: 'ready' } : b
              )
            );
            return;
          }

          if (type === 'leaderboard') {
            setLeaderboard(msg.leaderboard as LeaderboardEntryDto[]);
            return;
          }

          if (type === 'chat') {
            appendChatLocal(msg.message as ChatMessageDto);
            return;
          }

          if (type === 'innings_summary') {
            const summary = msg.summary as InningsSummaryDto;
            setSummaries((prev) => {
              const filtered = prev.filter(
                (s) => !(s.cycle === summary.cycle && s.innings === summary.innings)
              );
              return [summary, ...filtered];
            });
          }
        } catch {
          // Ignore malformed frames safely.
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    const handleOnline = () => {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reconnectAttempt = 0;
        connectSocket(lastSeqRef.current);
      }
    };
    const handleOffline = () => {
      setConnectionStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    void bootstrap();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      ws?.close();
    };
  }, [matchId, reloadNonce, mergeBall, appendChatLocal]);

  // Persist lightweight offline scorecard snapshot whenever score changes.
  useEffect(() => {
    if (match && scorecard && !isFromCache) {
      saveCache(matchId, {
        match,
        scorecard,
        balls: balls.slice(-40),
        lastSeq,
        cachedAt: new Date().toISOString(),
      });
    }
  }, [matchId, match, scorecard, balls, lastSeq, isFromCache]);

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return {
    match,
    scorecard,
    balls,
    leaderboard,
    chatMessages,
    summaries,
    lastSeq,
    loading,
    error,
    isFromCache,
    connectionStatus,
    replayedCount,
    lastBallFlash,
    retry,
    setLeaderboard,
    appendChatLocal,
  };
}
