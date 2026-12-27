import { MapPin } from 'lucide-react';
import type { BallDto, MatchDto, ScorecardDto } from '../types';

function chipClass(badge: string): string {
  if (badge.startsWith('W') && badge !== 'Wd' && !badge.startsWith('Wd+')) return 'badge-wicket';
  if (badge === '6') return 'badge-six';
  if (badge === '4') return 'badge-four';
  if (badge.startsWith('Wd') || badge.startsWith('Nb') || badge.startsWith('B') || badge.startsWith('LB')) {
    return 'badge-extra';
  }
  if (badge === '0') return 'badge-dot';
  return 'badge-run';
}

function flashLabel(ball: BallDto): { text: string; cls: string } {
  if (ball.isWicket) return { text: 'WICKET', cls: 'badge-wicket' };
  if (ball.extraType === 'wide') return { text: ball.totalRuns > 1 ? `WD+${ball.totalRuns - 1}` : 'WIDE', cls: 'badge-extra' };
  if (ball.extraType === 'noball') return { text: ball.runsBat > 0 ? `NB+${ball.runsBat}` : 'NO BALL', cls: 'badge-extra' };
  if (ball.runsBat === 6) return { text: 'SIX!', cls: 'badge-six' };
  if (ball.runsBat === 4) return { text: 'FOUR!', cls: 'badge-four' };
  if (ball.runsBat === 0) return { text: 'DOT', cls: 'badge-dot' };
  return { text: `${ball.totalRuns} RUN${ball.totalRuns === 1 ? '' : 'S'}`, cls: 'badge-run' };
}

interface ScoreboardProps {
  match: MatchDto;
  scorecard: ScorecardDto;
  lastBallFlash: BallDto | null;
}

export function Scoreboard({ match, scorecard, lastBallFlash }: ScoreboardProps) {
  const { current, innings } = scorecard;
  const activeInnings = innings[innings.length - 1];
  const activeBatters = activeInnings?.batters.filter((b) => !b.isOut).slice(-2) ?? [];
  const activeBowler = activeInnings?.bowlers[activeInnings.bowlers.length - 1] ?? null;
  const flash = lastBallFlash ? flashLabel(lastBallFlash) : null;

  return (
    <section className="card scoreboard" aria-label="Live scoreboard">
      <div className="score-meta">
        <span>
          <strong>{match.teamAShort}</strong> vs <strong>{match.teamBShort}</strong> · {match.format} · Innings {current.innings} · Cycle #{scorecard.cycle}
        </span>
        {match.venue && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <MapPin size={13} aria-hidden="true" />
            {match.venue}
          </span>
        )}
      </div>

      <div className="score-main-row">
        <div>
          <div className="score-team">{current.battingTeam}</div>
          <div className="score-digits tabular" aria-live="polite">
            {current.runs}/{current.wickets}
            <span className="score-overs tabular">({current.overs} ov)</span>
          </div>
          <div className="score-rates tabular">
            <span>
              CRR <strong>{current.runRate.toFixed(2)}</strong>
            </span>
            {current.innings === 2 && current.targetRuns !== null && (
              <>
                <span>
                  Target <strong>{current.targetRuns}</strong>
                </span>
                <span>
                  Need <strong>{current.runsNeeded ?? 0}</strong> off <strong>{current.ballsRemaining}</strong>
                </span>
                {current.requiredRunRate !== null && (
                  <span>
                    RRR <strong>{current.requiredRunRate.toFixed(2)}</strong>
                  </span>
                )}
              </>
            )}
            {match.status === 'completed' && match.winner && (
              <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>
                {match.winner === 'Tie' ? 'Match Tied!' : `${match.winner} won`} (new game on next ball)
              </span>
            )}
          </div>
        </div>

        {flash && (
          <div
            key={lastBallFlash?.seq}
            className={`flash-badge ${flash.cls}`}
            role="status"
            aria-label={`Latest delivery: ${flash.text}`}
          >
            {flash.text}
          </div>
        )}
      </div>

      <div className="this-over-row" aria-label="Deliveries in current over">
        <span className="this-over-label">This Over</span>
        {current.thisOver.length === 0 ? (
          <span className="small muted">Waiting for first ball…</span>
        ) : (
          current.thisOver.map((badge, idx) => (
            <span key={`${badge}-${idx}`} className={`over-chip tabular ${chipClass(badge)}`}>
              {badge}
            </span>
          ))
        )}
      </div>

      {(activeBatters.length > 0 || activeBowler) && (
        <div className="active-players">
          {activeBatters.map((b) => (
            <div key={b.name} className="player-pill">
              <span className="name">
                {b.name}
                {b.isOnStrike ? ' *' : ''}
              </span>
              <span className="stat tabular">
                {b.runs} ({b.balls}) · SR {b.strikeRate}
              </span>
            </div>
          ))}
          {activeBowler && (
            <div className="player-pill">
              <span className="name" style={{ color: 'var(--sky)' }}>
                {activeBowler.name}
              </span>
              <span className="stat tabular">
                {activeBowler.wickets}/{activeBowler.runsConceded} ({activeBowler.overs})
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
