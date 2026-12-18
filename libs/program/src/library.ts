import { FailureMode, InsightShot } from '@golf/insights';
import { z } from 'zod';

import libraryContent from '../content/drills.json';
import { Drill, DrillLibrary, DrillLibrarySchema } from './drill-content';

/**
 * The curated drill library's accessors — the move list.
 *
 * ONE library (§6.12 rule 1): every consumer selects a drill by `id` from
 * this content; nothing downstream invents a drill.
 *
 * Content is parsed and validated ONCE at module load so malformed content
 * fails at app startup — loudly, naming the drill — instead of silently when
 * a user is standing on the range.
 */

/** Just enough shape to name a drill in an error message; the real validation
    is DrillLibrarySchema. Kept separate so a drill whose `id` is itself the
    invalid field still degrades to an index rather than throwing here. */
const RawDrillIdSchema = z.object({ id: z.string().min(1) });
const RawDrillListSchema = z.object({ drills: z.array(z.unknown()) });

/** Render one zod issue as "drill "<id>": <field> — <message>" so a content
    typo points straight at the drill that carries it. */
function describeIssue(issue: z.ZodIssue, rawDrills: readonly unknown[]): string {
  const [head, index, ...rest] = issue.path;
  if (head === 'drills' && typeof index === 'number') {
    const named = RawDrillIdSchema.safeParse(rawDrills[index]);
    const who = named.success ? `"${named.data.id}"` : `#${index}`;
    const field = rest.length > 0 ? rest.join('.') : '(drill)';
    return `drill ${who}: ${field} — ${issue.message}`;
  }
  const path = issue.path.join('.');
  return `${path.length > 0 ? path : '(root)'} — ${issue.message}`;
}

/**
 * Validate raw library content. Exported so content can be linted (and the
 * failure path tested) without going through the bundled JSON.
 *
 * Duplicate ids are rejected on top of the schema: ids are the only handle
 * findings, recaps and the coach's allow-list have on a drill, so two drills
 * sharing one would make `drillById` ambiguous.
 */
export function parseDrillLibrary(content: unknown): DrillLibrary {
  const rawList = RawDrillListSchema.safeParse(content);
  const rawDrills = rawList.success ? rawList.data.drills : [];

  const parsed = DrillLibrarySchema.safeParse(content);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => describeIssue(issue, rawDrills))
      .join('; ');
    throw new Error(`Invalid drill library content: ${detail}`);
  }

  const seen = new Set<string>();
  for (const drill of parsed.data.drills) {
    if (seen.has(drill.id)) {
      throw new Error(
        `Invalid drill library content: drill "${drill.id}": id — duplicate drill id`,
      );
    }
    seen.add(drill.id);
  }

  return parsed.data;
}

/** Validated at import time — bad content is a startup crash, by design. */
const LIBRARY: DrillLibrary = parseDrillLibrary(libraryContent);

/** Every id in the library, for the coach's allow-list (§6.12 rule 1). */
export const DRILL_IDS: readonly string[] = Object.freeze(
  LIBRARY.drills.map((drill) => drill.id),
);

/** The validated library, including its `libraryVersion`. */
export function loadDrillLibrary(): DrillLibrary {
  return LIBRARY;
}

/** Copy, so a caller iterating the library can never reorder or truncate it. */
export function allDrills(): Drill[] {
  return [...LIBRARY.drills];
}

export function drillById(id: string): Drill | null {
  return LIBRARY.drills.find((drill) => drill.id === id) ?? null;
}

/**
 * Drills indicated for a failure mode, optionally narrowed to a club
 * category. An empty `clubCategories` means "all clubs"; a non-empty one is a
 * hard filter, so a wedge-only drill is never offered for an iron finding.
 *
 * `mode` is the engine's FailureMode: if the content enum ever drifts from
 * it, the `addresses.includes` below stops compiling — the tripwire that
 * keeps a drill from being unmatchable in silence.
 */
export function drillsForFailureMode(
  mode: FailureMode,
  clubCategory?: InsightShot['clubCategory'],
): Drill[] {
  return LIBRARY.drills.filter((drill) => {
    if (!drill.addresses.includes(mode)) return false;
    if (clubCategory === undefined) return true;
    if (drill.clubCategories.length === 0) return true;
    return drill.clubCategories.includes(clubCategory);
  });
}
