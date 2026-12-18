import { DrillSchema } from './drill-content';
import {
  allDrills,
  drillById,
  drillsForFailureMode,
  DRILL_IDS,
  loadDrillLibrary,
  parseDrillLibrary,
} from './library';

/** The ids the curated content ships with (BUILD_SPEC §6.10). Hard-coded so
    adding or renaming a drill has to be a deliberate edit here too. */
const EXPECTED_IDS = [
  'wedge-distance-control',
  'flexion-through-impact',
  'start-line-gate',
  'strike-centering',
  'tempo-ladder',
  'curve-control',
  'face-control-gate',
  'path-rails',
  'face-to-path-dial',
  'low-point-line',
  'shaft-lean-ladder',
];

/** A raw (unparsed) drill object, for exercising the content failure paths.
    Deliberately a plain record so tests can plant invalid values. */
function rawDrill(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'test-drill',
    version: 1,
    name: 'Test drill',
    summary: 'A drill built by hand for the loader tests.',
    targets: ['carryM'],
    addresses: ['short'],
    protocol: 'Hit ten balls.',
    tolerance: { metric: 'carryM', iqrMultiple: 1 },
    graduation: {
      remeasureShots: 10,
      metricGapClosed: 0.5,
      outcomeImprovement: 0.25,
    },
    clubCategories: [],
    ...overrides,
  };
}

describe('drill library content', () => {
  it('parses at module load and every drill re-validates', () => {
    const library = loadDrillLibrary();
    expect(library.libraryVersion).toBe(2);
    expect(library.drills).toHaveLength(EXPECTED_IDS.length);
    for (const drill of library.drills) {
      expect(DrillSchema.safeParse(drill).success).toBe(true);
    }
  });

  it('DRILL_IDS covers the content exactly, in content order', () => {
    expect(DRILL_IDS).toEqual(EXPECTED_IDS);
    expect(allDrills().map((drill) => drill.id)).toEqual(EXPECTED_IDS);
  });

  it('allDrills hands back a copy, so callers cannot mutate the library', () => {
    const first = allDrills();
    first.length = 0;
    expect(allDrills()).toHaveLength(EXPECTED_IDS.length);
  });

  it('every drill declares a tolerance metric it also targets', () => {
    for (const drill of allDrills()) {
      expect(drill.targets).toContain(drill.tolerance.metric);
    }
  });
});

describe('drillById', () => {
  it('finds a drill by id', () => {
    const drill = drillById('start-line-gate');
    expect(drill?.name).toBe('Start-line gate');
    expect(drill?.addresses).toEqual(['pull', 'push']);
  });

  it('returns null for an unknown id', () => {
    expect(drillById('no-such-drill')).toBeNull();
    expect(drillById('')).toBeNull();
  });
});

describe('drillsForFailureMode', () => {
  it('matches on addresses', () => {
    expect(drillsForFailureMode('pull').map((d) => d.id)).toEqual([
      'start-line-gate',
      'face-control-gate',
      'path-rails',
    ]);
    expect(drillsForFailureMode('over-curve').map((d) => d.id)).toEqual([
      'curve-control',
      'path-rails',
      'face-to-path-dial',
    ]);
    expect(drillsForFailureMode('short').map((d) => d.id)).toEqual([
      'wedge-distance-control',
      'flexion-through-impact',
      'tempo-ladder',
      'low-point-line',
      'shaft-lean-ladder',
    ]);
  });

  it('excludes a wedge-only drill for an iron, keeps the all-club ones', () => {
    // wedge-distance-control is clubCategories: ['wedge']; flexion and tempo
    // are empty = all clubs; low-point and shaft-lean list iron explicitly.
    expect(drillsForFailureMode('short', 'iron').map((d) => d.id)).toEqual([
      'flexion-through-impact',
      'tempo-ladder',
      'low-point-line',
      'shaft-lean-ladder',
    ]);
  });

  it('keeps the wedge-only drill for a wedge', () => {
    expect(drillsForFailureMode('short', 'wedge').map((d) => d.id)).toEqual([
      'wedge-distance-control',
      'flexion-through-impact',
      'tempo-ladder',
      'low-point-line',
      'shaft-lean-ladder',
    ]);
  });

  it('returns an empty list when nothing addresses the mode for that club', () => {
    // 'long' is addressed by wedge-distance-control (wedge), tempo-ladder
    // (all clubs) and shaft-lean-ladder (iron/wedge/hybrid); a driver keeps
    // only tempo-ladder.
    expect(drillsForFailureMode('long', 'driver').map((d) => d.id)).toEqual([
      'tempo-ladder',
    ]);
    expect(drillsForFailureMode('pull', 'putter').map((d) => d.id)).toEqual([
      'start-line-gate',
      'face-control-gate',
      'path-rails',
    ]);
  });
});

describe('parseDrillLibrary', () => {
  it('accepts hand-built valid content', () => {
    const library = parseDrillLibrary({
      libraryVersion: 3,
      drills: [rawDrill()],
    });
    expect(library.libraryVersion).toBe(3);
    expect(library.drills[0].id).toBe('test-drill');
  });

  it('names the offending drill id when a field is invalid', () => {
    expect(() =>
      parseDrillLibrary({
        libraryVersion: 1,
        drills: [
          rawDrill(),
          rawDrill({
            id: 'broken-drill',
            tolerance: { metric: 'carryM', iqrMultiple: -1 },
          }),
        ],
      }),
    ).toThrow(/drill "broken-drill": tolerance\.iqrMultiple/);
  });

  it('names the offending drill id when its target metric is unknown', () => {
    expect(() =>
      parseDrillLibrary({
        libraryVersion: 1,
        drills: [rawDrill({ id: 'bad-metric', targets: ['vibes'] })],
      }),
    ).toThrow(/drill "bad-metric": targets\.0/);
  });

  it('falls back to the index when the drill has no usable id', () => {
    expect(() =>
      parseDrillLibrary({
        libraryVersion: 1,
        drills: [rawDrill(), rawDrill({ id: 42 })],
      }),
    ).toThrow(/drill #1: id/);
  });

  it('rejects duplicate ids, which would make drillById ambiguous', () => {
    expect(() =>
      parseDrillLibrary({
        libraryVersion: 1,
        drills: [rawDrill(), rawDrill()],
      }),
    ).toThrow(/drill "test-drill": id — duplicate drill id/);
  });

  it('rejects content that is not a library at all', () => {
    expect(() => parseDrillLibrary({ drills: [] })).toThrow(
      /Invalid drill library content/,
    );
    expect(() => parseDrillLibrary(null)).toThrow(/Invalid drill library content/);
  });
});
