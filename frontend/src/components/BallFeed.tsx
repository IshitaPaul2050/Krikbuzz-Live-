import type { BallDto } from '../types';

function outcomeBadge(ball: BallDto): { text: string; cls: string } {
  if (ball.isWicket) return { text: 'W', cls: 'badge-wicket' };
  if (ball.extraType === 'wide') return { text: ball.totalRuns > 1 ? `Wd+${ball.totalRuns - 1}` : 'Wd', cls: 'badge-extra' };
  if (ball.extraType === 'noball') return { text: ball.runsBat > 0 ? `Nb+${ball.runsBat}` : 'Nb', cls: 'badge-extra' };
  if (ball.extraType === 'bye') return { text: `B${ball.runsExtras}`, cls: 'badge-extra' };
  if (ball.extraType === 'legbye') return { text: `LB${ball.runsExtras}`, cls: 'badge-extra' };
  if (ball.runsBat === 6) return { text: '6', cls: 'badge-six' };
  if (ball.runsBat === 4) return { text: '4', cls: 'badge-four' };
  if (ball.runsBat === 0) return { text: '0', cls: 'badge-dot' };
  return { text: String(ball.runsBat), cls: 'badge-run' };
}

interface BallFeedProps {
  balls: BallDto[];
}

export function BallFeed({ balls }: BallFeedProps) {
  const newestFirst = [...balls].reverse();

  return (
    <div className="panel-body">
      {newestFirst.length === 0 ? (
        <div className="empty-state">
          No deliveries bowled yet. The live ball feed will appear here automatically.
        </div>
      ) : (
        <div className="feed-list" role="feed" aria-label="Ball-by-ball commentary feed">
          {newestFirst.map((ball) => {
            const badge = outcomeBadge(ball);
            return (
              <article key={ball.seq} className="ball-item">
                <div className="ball-outcome-col">
                  <span className={`over-chip tabular ${badge.cls}`}>{badge.text}</span>
                  <span className="ball-over-label tabular">{ball.overLabel}</span>
                </div>
                <div>
                  <div className="ball-title">
                    <span>
                      {ball.bowler} to {ball.batter}
                    </span>
                    <span className="ball-score-tag tabular">
                      {ball.score.runs}/{ball.score.wickets} · #{ball.seq}
                    </span>
                  </div>
                  <p className={`ball-commentary ${ball.commentary ? '' : 'pending'}`}>
                    {ball.commentary ?? 'Generating AI commentary…'}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
