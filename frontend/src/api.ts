import type {
  AskResponseDto,
  BallDto,
  ChatMessageDto,
  InningsSummaryDto,
  LeaderboardEntryDto,
  MatchDto,
  PredictionBucket,
  PredictionDto,
  PublicUser,
  ScorecardDto,
} from './types';

const TOKEN_STORAGE_KEY = 'krikbuzz_token';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryAfter?: number;

  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...init, headers });
  const retryHeader = res.headers.get('retry-after');
  const retryAfter = retryHeader ? Number(retryHeader) : undefined;

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const errObj = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      errObj?.code ?? 'REQUEST_FAILED',
      errObj?.message ?? `Request failed (${res.status})`,
      retryAfter
    );
  }

  return payload as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return apiFetch<{ token: string; user: PublicUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  me() {
    return apiFetch<{ user: PublicUser }>('/api/auth/me');
  },
  getMatch(matchId: string) {
    return apiFetch<{ match: MatchDto; scorecard: ScorecardDto }>(
      `/api/matches/${encodeURIComponent(matchId)}`
    );
  },
  getBalls(matchId: string, since = 0) {
    return apiFetch<{ balls: BallDto[]; lastSeq: number; hasMore: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  getLeaderboard(matchId: string) {
    return apiFetch<{ matchId: string; leaderboard: LeaderboardEntryDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getMyPredictions(matchId: string) {
    return apiFetch<{ predictions: PredictionDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`
    );
  },
  placePrediction(matchId: string, innings: 1 | 2, over: number, bucket: PredictionBucket) {
    return apiFetch<{ prediction: PredictionDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify({ innings, over, bucket }),
      }
    );
  },
  getChat(matchId: string, limit = 60) {
    return apiFetch<{ matchId: string; messages: ChatMessageDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`
    );
  },
  postChat(matchId: string, text: string) {
    return apiFetch<{ message: ChatMessageDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    );
  },
  askMatch(matchId: string, question: string) {
    return apiFetch<AskResponseDto>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },
  getSummaries(matchId: string) {
    return apiFetch<{ matchId: string; summaries: InningsSummaryDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/summaries`
    );
  },
  simulate(matchId: string, action: 'step' | 'start' | 'stop', count = 1) {
    return apiFetch<{ lastSeq: number; generated?: number; running?: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify({ action, count }),
      }
    );
  },
};
