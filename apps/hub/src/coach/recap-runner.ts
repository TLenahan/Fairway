import { randomUUID } from 'node:crypto';

import Anthropic from '@anthropic-ai/sdk';
import { buildDailySessionExport, parseCoachRecap } from '@golf/coach';
import {
  AnalysisVerdict,
  DataStore,
  Handedness,
  practiceDayOf,
} from '@golf/types';
import { z } from 'zod';

import { buildInsightsPayload } from '../insights-payload';
import { ensureCoachResources, runCoachSession } from './coach-agent';

const COACH_MODEL = 'claude-opus-5';

export interface CoachRunnerConfig {
  client: Anthropic;
  data: DataStore;
  dataDir: string;
  handedness: z.infer<typeof Handedness>;
}

/**
 * The coach recap, once a practice day is ended (training design §10 row 11:
 * never after each of the day's visits). Assembles the day's export from
 * the hub DB — every session that started that day, as one — runs the
 * Reform Coach managed agent, and persists the recap to the analyses table
 * against the day's last session (the same shape the phone app renders).
 */
export async function runPracticeDayRecap(
  config: CoachRunnerConfig,
  day: string,
): Promise<void> {
  const { client, data } = config;
  const sessions = (await data.listSessions())
    .filter((s) => practiceDayOf(s.startedAt) === day)
    .sort((a, b) => a.startedAt - b.startedAt);
  if (sessions.length === 0) return; // nothing hit that day
  const first = sessions[0];
  const last = sessions[sessions.length - 1];
  // The day as one session: its first start, its last end; the focus only
  // when every visit shared it.
  const session = {
    ...last,
    startedAt: first.startedAt,
    focusClubId: sessions.every((s) => s.focusClubId === last.focusClubId)
      ? last.focusClubId
      : null,
    // the whole day, not one of its visits
    visitKind: null,
    visitIndex: null,
    cueId: null,
    cueInHead: null,
    firstSeenAt: null,
  };
  const sessionId = last.id;

  const [shotLists, swingLists, clubs] = await Promise.all([
    Promise.all(sessions.map((s) => data.listShots(s.id))),
    Promise.all(sessions.map((s) => data.listWristSwings(s.id))),
    data.listClubs({ includeArchived: true }),
  ]);
  const shots = shotLists.flat();
  const swings = swingLists.flat();
  if (shots.length === 0) return; // nothing to coach

  // The engine over the whole history, this session's shots included.
  const insights = await buildInsightsPayload(data);

  // The coach consumes these numbers and never recomputes them (§6.12 rule 2).
  const payload = buildDailySessionExport(
    session,
    shots,
    swings,
    clubs,
    config.handedness,
    insights,
  );

  const resources = await ensureCoachResources(client, config.dataDir);
  const text = await runCoachSession(
    client,
    resources,
    JSON.stringify(payload),
    `Recap ${day}`,
  );

  const recap = parseCoachRecap(text);
  const verdict: AnalysisVerdict = recap.verdict ?? {
    headline: recap.narrative.split('\n')[0]?.slice(0, 120) ?? 'Session recap',
    issues: [],
    strengths: [],
    drills: [],
    caveats: ['coach verdict JSON missing — narrative only'],
  };

  await data.saveAnalysis({
    id: randomUUID(),
    sessionId,
    scope: 'session',
    model: COACH_MODEL,
    createdAt: Date.now(),
    verdict,
    narrative: recap.narrative,
    inputSummary: payload,
  });
}
