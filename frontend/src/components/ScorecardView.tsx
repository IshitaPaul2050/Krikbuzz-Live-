import type { ScorecardDto } from '../types';

interface ScorecardViewProps {
  scorecard: ScorecardDto;
}

export function ScorecardView({ scorecard }: ScorecardViewProps) {
  return (
    <div className="panel-body" style={{ display: 'grid', gap: 18 }}>
      {[...scorecard.innings].reverse().map((inn) => (
        <section key={inn.innings} aria-label={`Innings ${inn.innings} scorecard`}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: '0.95rem' }}>
              {inn.battingTeam} — Innings {inn.innings}
            </h3>
            <span className="tabular" style={{ fontWeight: 700, color: 'var(--emerald)' }}>
              {inn.runs}/{inn.wickets} ({inn.overs})
            </span>
          </div>

          {inn.batters.length === 0 ? (
            <div className="empty-state">Innings has not started yet.</div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Batter</th>
                      <th>R</th>
                      <th>B</th>
                      <th>4s</th>
                      <th>6s</th>
                      <th>SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inn.batters.map((b) => (
                      <tr key={b.name}>
                        <td>
                          <strong>
                            {b.name}
                            {b.isOnStrike ? ' *' : ''}
                          </strong>
                          <span className="sub-dismissal">
                            {b.isOut ? b.dismissal : 'not out'}
                          </span>
                        </td>
                        <td className="tabular"><strong>{b.runs}</strong></td>
                        <td className="tabular">{b.balls}</td>
                        <td className="tabular">{b.fours}</td>
                        <td className="tabular">{b.sixes}</td>
                        <td className="tabular">{b.strikeRate.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="small muted tabular" style={{ margin: '8px 0 12px' }}>
                Extras: <strong>{inn.extras.total}</strong> (w {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes}) · 4s: {inn.fours} · 6s: {inn.sixes}
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Bowler</th>
                      <th>O</th>
                      <th>R</th>
                      <th>W</th>
                      <th>Econ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inn.bowlers.map((bw) => (
                      <tr key={bw.name}>
                        <td><strong>{bw.name}</strong></td>
                        <td className="tabular">{bw.overs}</td>
                        <td className="tabular">{bw.runsConceded}</td>
                        <td className="tabular"><strong>{bw.wickets}</strong></td>
                        <td className="tabular">{bw.economy.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ))}
    </div>
  );
}
