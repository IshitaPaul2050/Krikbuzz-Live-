import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { api, ApiError } from '../api';
import type {
  LeaderboardEntryDto,
  MatchDto,
  PredictionBucket,
  PredictionDto,
  PublicUser,
  ScorecardDto,
} from '../types';

const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

interface PredictionsPanelProps {
  match: MatchDto;
  scorecard: ScorecardDto;
  leaderboard: LeaderboardEntryDto[];
  user: PublicUser | null;
  onRequireAuth: () => void;
}

export function PredictionsPanel({
  match,
  scorecard,
  leaderboard,
  user,
  onRequireAuth,
}: PredictionsPanelProps) {
  const defaultInnings: 1 | 2 = match.status === 'completed' ? 1 : scorecard.currentInnings;
  const defaultOver =
    match.status === 'completed'
      ? 0
      : Math.min(
          match.oversLimit - 1,
          scorecard.current.legalBalls === 0
            ? 0
            : Math.floor(scorecard.current.legalBalls / 6) + 1
        );

  const [innings, setInnings] = useState<1 | 2>(defaultInnings);
  const [over, setOver] = useState<number>(defaultOver);
  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setInnings(defaultInnings);
    setOver(defaultOver);
  }, [defaultInnings, defaultOver, scorecard.cycle]);

  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    let active = true;
    api
      .getMyPredictions(match.id)
      .then((res) => {
        if (active) setMyPredictions(res.predictions);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [match.id, user, leaderboard, scorecard.lastSeq]);

  async function handleSubmit() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const { prediction } = await api.placePrediction(match.id, innings, over, bucket);
      setMyPredictions((prev) => [prediction, ...prev]);
      setFeedback({
        type: 'ok',
        text: `Locked in "${bucket}" for Innings ${innings}, Over ${over}!`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not save prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel-body">
      <div style={{ marginBottom: 10 }}>
        <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 2 }}>
          Predict runs in an upcoming over
        </div>
        <div className="small muted">
          <strong>10 pts</strong> exact bucket · <strong>3 pts</strong> adjacent · locks at first ball
        </div>
      </div>

      <div className="form-row" style={{ marginBottom: 8 }}>
        <label className="small muted" htmlFor="pred-innings">
          Innings
        </label>
        <select
          id="pred-innings"
          className="select"
          value={innings}
          onChange={(e) => setInnings(Number(e.target.value) as 1 | 2)}
        >
          <option value={1} disabled={match.status !== 'completed' && scorecard.currentInnings > 1}>
            Innings 1
          </option>
          <option value={2}>Innings 2</option>
        </select>

        <label className="small muted" htmlFor="pred-over">
          Over
        </label>
        <input
          id="pred-over"
          className="select tabular"
          type="number"
          min={0}
          max={match.oversLimit - 1}
          value={over}
          onChange={(e) =>
            setOver(Math.max(0, Math.min(match.oversLimit - 1, Number(e.target.value) || 0)))
          }
          style={{ width: 72 }}
        />
      </div>

      <div className="bucket-grid" role="radiogroup" aria-label="Runs bucket prediction">
        {BUCKETS.map((b) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={bucket === b}
            className={`bucket-btn tabular ${bucket === b ? 'selected' : ''}`}
            onClick={() => setBucket(b)}
          >
            {b}
          </button>
        ))}
      </div>

      <button
        type="button"
        className="btn btn-primary"
        style={{ width: '100%' }}
        onClick={handleSubmit}
        disabled={submitting}
      >
        {user ? (submitting ? 'Submitting…' : `Predict ${bucket} runs`) : 'Sign in to predict'}
      </button>

      {feedback && (
        <div
          className={`inline-msg ${feedback.type === 'ok' ? 'msg-success' : 'msg-error'}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          {feedback.text}
        </div>
      )}

      {user && myPredictions.length > 0 && (
        <>
          <hr className="divider" />
          <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: 4 }}>
            Your predictions
          </div>
          <div className="prediction-list">
            {myPredictions.slice(0, 6).map((p) => (
              <div key={p.id} className="prediction-row tabular">
                <span>
                  Inn {p.innings}, Ov {p.over} · <strong>{p.bucket}</strong>
                  {p.status === 'scored' && p.actualRuns !== null && (
                    <span className="muted"> (actual {p.actualRuns})</span>
                  )}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {p.status === 'scored' && (
                    <strong style={{ color: 'var(--emerald)' }}>+{p.pointsAwarded ?? 0}</strong>
                  )}
                  <span className={`pill pill-${p.status}`}>{p.status}</span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <hr className="divider" />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.88rem', marginBottom: 8 }}>
        <Trophy size={15} color="#f59e0b" aria-hidden="true" />
        Live Leaderboard
      </div>

      {leaderboard.length === 0 ? (
        <div className="empty-state" style={{ padding: '16px 8px' }}>
          No predictions yet — be the first on the board!
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Fan</th>
                <th>Exact</th>
                <th>Adj</th>
                <th>Pts</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((entry) => (
                <tr key={entry.userId}>
                  <td>
                    <span className="muted tabular" style={{ marginRight: 6 }}>
                      #{entry.rank}
                    </span>
                    <strong>{entry.name}</strong>
                    {user?.id === entry.userId && (
                      <span className="pill pill-scored" style={{ marginLeft: 6 }}>
                        You
                      </span>
                    )}
                  </td>
                  <td className="tabular">{entry.exactHits}</td>
                  <td className="tabular">{entry.adjacentHits}</td>
                  <td className="tabular">
                    <strong style={{ color: 'var(--emerald)' }}>{entry.points}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
