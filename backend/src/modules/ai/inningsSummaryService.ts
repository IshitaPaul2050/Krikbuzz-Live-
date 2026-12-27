import crypto from 'node:crypto';
import type { Database } from '../../db/connection.js';
import type { BallRecordedEvent } from '../matches/events.js';
import type { MatchesRepository } from '../matches/matches.repository.js';
import type { LlmClient } from './llmClient.js';

export interface InningsSummaryDto {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summaryText: string;
  highlights: string[];
  createdAt: string;
}

export type SummaryBroadcastFn = (summary: InningsSummaryDto) => void;

export class InningsSummaryService {
  private onBroadcast: SummaryBroadcastFn | null = null;

  constructor(
    private readonly db: Database,
    private readonly matchesRepository: MatchesRepository,
    private readonly llm: LlmClient
  ) {}

  setBroadcaster(fn: SummaryBroadcastFn): void {
    this.onBroadcast = fn;
  }

  listSummaries(matchId: string): InningsSummaryDto[] {
    const rows = this.db
      .prepare(
        `SELECT id, match_id, cycle, innings, summary_text, highlights_json, created_at
           FROM innings_summaries
          WHERE match_id = ?
          ORDER BY cycle DESC, innings ASC`
      )
      .all(matchId) as Array<{
      id: string;
      match_id: string;
      cycle: number;
      innings: 1 | 2;
      summary_text: string;
      highlights_json: string;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      matchId: row.match_id,
      cycle: row.cycle,
      innings: row.innings,
      summaryText: row.summary_text,
      highlights: JSON.parse(row.highlights_json) as string[],
      createdAt: row.created_at,
    }));
  }

  queueInningsSummary(event: BallRecordedEvent): void {
    if (!event.inningsEnded) {
      return;
    }
    void this.generateAndSave(event).catch((error) => {
      console.warn(
        `[summary] Failed to generate innings summary for ${event.matchId}:`,
        error instanceof Error ? error.message : error
      );
    });
  }

  async generateAndSave(event: BallRecordedEvent): Promise<InningsSummaryDto> {
    const inningsNum = event.ball.innings;
    const cycle = event.ball.cycle;
    const innScore = event.scorecard.innings.find((i) => i.innings === inningsNum);
    const inningsBalls = this.matchesRepository.getBallsForInnings(
      event.matchId,
      cycle,
      inningsNum
    );

    const battingTeam = innScore?.battingTeam ?? event.match.battingTeam;
    const runs = innScore?.runs ?? event.ball.score.runs;
    const wickets = innScore?.wickets ?? event.ball.score.wickets;
    const overs = innScore?.overs ?? event.ball.score.overs;
    const runRate = innScore?.runRate ?? event.ball.score.runRate;
    const fours = innScore?.fours ?? 0;
    const sixes = innScore?.sixes ?? 0;
    const extras = innScore?.extras.total ?? 0;

    const topBatter = innScore?.batters.length
      ? [...innScore.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;
    const topBowler = innScore?.bowlers.length
      ? [...innScore.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
      : null;

    // Biggest over
    const runsByOver = new Map<number, number>();
    for (const b of inningsBalls) {
      runsByOver.set(b.over_number, (runsByOver.get(b.over_number) ?? 0) + b.total_runs);
    }
    let biggestOver: { over: number; runs: number } | null = null;
    for (const [over, overRuns] of runsByOver.entries()) {
      if (!biggestOver || overRuns > biggestOver.runs) {
        biggestOver = { over, runs: overRuns };
      }
    }

    const fallbackSummary = `${battingTeam} finished innings ${inningsNum} on ${runs}/${wickets} in ${overs} overs (RR ${runRate}).`;
    const fallbackHighlights = [
      topBatter
        ? `Top scorer: ${topBatter.name} with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
        : `Total boundaries: ${fours} fours and ${sixes} sixes.`,
      topBowler && topBowler.wickets > 0
        ? `Bowling standout: ${topBowler.name} took ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs.`
        : `Extras conceded: ${extras} runs across ${overs} overs.`,
      biggestOver
        ? `Biggest over: over ${biggestOver.over} yielded ${biggestOver.runs} runs (${fours} fours, ${sixes} sixes overall).`
        : `Innings run rate: ${runRate} per over.`,
    ];

    let summaryText = fallbackSummary;
    let highlights = fallbackHighlights;

    if (this.llm.isExternal) {
      const raw = await this.llm.complete({
        system:
          'Generate an innings recap strictly from the provided JSON stats. Respond ONLY with JSON: {"summary": string, "highlights": [string, string, string]}. Never invent numbers or facts.',
        user: JSON.stringify({
          innings: inningsNum,
          battingTeam,
          runs,
          wickets,
          overs,
          runRate,
          fours,
          sixes,
          extras,
          topBatter,
          topBowler,
          biggestOver,
        }),
        maxTokens: 200,
        temperature: 0.2,
        jsonMode: true,
      });

      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { summary?: unknown; highlights?: unknown };
          if (
            typeof parsed.summary === 'string' &&
            Array.isArray(parsed.highlights) &&
            parsed.highlights.length === 3 &&
            parsed.highlights.every((h) => typeof h === 'string')
          ) {
            summaryText = parsed.summary.trim();
            highlights = parsed.highlights.map((h) => (h as string).trim());
          }
        } catch {
          // Fall back cleanly to deterministic grounded recap.
        }
      }
    }

    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO innings_summaries (id, match_id, cycle, innings, summary_text, highlights_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
           summary_text = excluded.summary_text,
           highlights_json = excluded.highlights_json,
           created_at = datetime('now')`
      )
      .run(id, event.matchId, cycle, inningsNum, summaryText, JSON.stringify(highlights));

    const saved: InningsSummaryDto = {
      id,
      matchId: event.matchId,
      cycle,
      innings: inningsNum,
      summaryText,
      highlights,
      createdAt: new Date().toISOString(),
    };

    this.onBroadcast?.(saved);
    return saved;
  }
}
