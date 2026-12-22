import { useEffect, useRef, useState } from 'react';

import type { ShotIntent } from '@golf/types';

import { CalibrateOverlay } from './CalibrateOverlay';
import { ClubBar, INTENTS } from './ClubBar';
import { ClubPicker } from './ClubPicker';
import { DayBar } from './DayBar';
import { ExperimentCard } from './ExperimentCard';
import { FocusCard } from './FocusCard';
import { GuessCard } from './GuessCard';
import { clubColor, shotNumbers } from './clubs';
import { HelpOverlay } from './HelpOverlay';
import { ImpactView } from './ImpactView';
import { InsightsView } from './InsightsView';
import { loadPhrases } from './hum';
import { LadderCard } from './LadderCard';
import { LiveView } from './LiveView';
import { PlanBar } from './PlanBar';
import { loadJustHit, saveJustHit } from './just-hit';
import { loadRevealedAt, saveRevealedAt, splitHidden } from './reveal';
import { SessionView } from './SessionView';
import { CaptureProps } from './ShotTable';
import { Mark, TopBar, View, VIEWS } from './TopBar';
import { useClips, useImpactFrames, useLastShot } from './use-captures';
import { isLive, useHub, useNow } from './use-hub';
import { useInsights, useRecaps } from './use-insights';
import { useKeys } from './use-keys';
import { WallView } from './WallView';

const CLUB_FLASH_MS = 2200;

/**
 * Fairway Hub. One screen, four views, one club bar that never goes away.
 * The shot on screen follows the latest ball unless one is picked; the next
 * ball always brings it back to live.
 */
export function App(): React.JSX.Element {
  const { snapshot, connected, send } = useHub();
  const insights = useInsights(snapshot);
  const recaps = useRecaps(snapshot);
  const clipsByShot = useClips(snapshot);
  const framesByShot = useImpactFrames(snapshot);
  const now = useNow();

  const [view, setView] = useState<View>('live');
  // Opened at /#wall: the Wall fills the window, for a second monitor.
  const standalone = window.location.hash === '#wall';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // the hum's words: yours to change, kept in this browser
  const [phrases, setPhrases] = useState(loadPhrases);
  const [picking, setPicking] = useState(false);
  const [help, setHelp] = useState(false);
  const [openFramesId, setOpenFramesId] = useState<string | null>(null);
  const [openClipId, setOpenClipId] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const [justHit, setJustHit] = useState(loadJustHit);
  const toggleJustHit = (): void => {
    saveJustHit(!justHit);
    setJustHit(!justHit);
  };
  const [revealedAt, setRevealedAt] = useState(loadRevealedAt);
  // Balls set to show after the visit are kept off every view until shown;
  // just hitting shows every ball.
  const revealLimit = justHit ? Number.POSITIVE_INFINITY : revealedAt;
  const { shown: shots, hidden } = splitHidden(
    snapshot?.shots ?? [],
    revealLimit,
  );
  // Until the session's first ball, the Wall shows the last one from before,
  // unless that one is a ball still hidden until the visit's end.
  const lastShot = useLastShot(snapshot !== null && shots.length === 0);
  const earlier =
    lastShot && splitHidden([lastShot], revealLimit).shown.length > 0
      ? lastShot
      : null;
  const reveal = (): void => {
    const at = Math.max(...hidden.map((shot) => shot.capturedAt));
    saveRevealedAt(at);
    setRevealedAt(at);
  };

  // A planned visit shows its numbers once it is over.
  const visitIndex = snapshot?.activeVisit?.index ?? null;
  const previousVisit = useRef(visitIndex);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  useEffect(() => {
    const before = previousVisit.current;
    previousVisit.current = visitIndex;
    if (before === null || before === visitIndex) return;
    // the hub's clock, as Show hidden balls uses: the screen's may differ
    if (hiddenRef.current.length === 0) return;
    const at = Math.max(...hiddenRef.current.map((shot) => shot.capturedAt));
    saveRevealedAt(at);
    setRevealedAt(at);
  }, [visitIndex]);

  // Guess it: the newest ball, hidden or not, until guessed or skipped.
  const [skippedGuess, setSkippedGuess] = useState<string | null>(null);
  const newest = snapshot?.shots.find((shot) => !shot.discarded) ?? null;
  const guessFor =
    !justHit &&
    newest &&
    newest.id !== skippedGuess &&
    (newest.guessSide === null || newest.guessDepth === null)
      ? newest
      : null;
  const latestId = shots[0]?.id ?? null;
  const activeClubId = snapshot?.activeClubId ?? null;

  // A new ball always brings the screen back to live.
  useEffect(() => setSelectedId(null), [latestId]);

  // Confirm every club change full-screen, so a change is never silent.
  const previousClub = useRef(activeClubId);
  useEffect(() => {
    const before = previousClub.current;
    previousClub.current = activeClubId;
    if (before === activeClubId || activeClubId === null) return;
    setFlash(activeClubId);
    const timer = window.setTimeout(() => setFlash(null), CLUB_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [activeClubId]);

  const calibrating = snapshot?.wristCalibration?.capture != null;
  const overlay = picking || help || calibrating;
  const live = isLive(snapshot);

  const startSession = (): void => {
    if (!snapshot || activeClubId === null || live) return;
    send({ cmd: 'startSession', intent: snapshot.activeIntent });
  };

  const chooseClub = (clubId: string): void => {
    setPicking(false);
    send({ cmd: 'selectClub', clubId });
  };

  const setIntent = (intent: ShotIntent): void =>
    send({ cmd: 'setActiveIntent', intent });

  const step = (delta: number): void => {
    if (shots.length === 0) return;
    const at =
      selectedId === null ? 0 : shots.findIndex((s) => s.id === selectedId);
    // the list is newest first: older is further along it
    const next = Math.max(0, Math.min(shots.length - 1, at - delta));
    setSelectedId(next === 0 ? null : shots[next].id);
  };

  useKeys((event) => {
    const tab = VIEWS.find((t) => t.key === event.key);
    if (tab) {
      setView(tab.view);
      return true;
    }
    switch (event.key) {
      case 'c':
      case 'C':
        setPicking(true);
        return true;
      case 'i':
      case 'I': {
        if (!snapshot) return false;
        const at = INTENTS.indexOf(snapshot.activeIntent);
        setIntent(INTENTS[(at + 1) % INTENTS.length]);
        return true;
      }
      case 'Enter':
        if (live) return false;
        startSession();
        return true;
      case '?':
        setHelp(true);
        return true;
      case 'j':
      case 'J':
        toggleJustHit();
        return true;
      case 'Escape':
      case 'l':
      case 'L':
        setSelectedId(null);
        return true;
      case 'ArrowLeft':
        if (view === 'impact' || view === 'wall' || standalone) return false;
        step(-1);
        return true;
      case 'ArrowRight':
        if (view === 'impact' || view === 'wall' || standalone) return false;
        step(1);
        return true;
      default:
        return false;
    }
  }, !overlay);

  if (!snapshot) {
    return (
      <div className="splash">
        <Mark size={64} />
        <div className="wordmark big">FAIRWAY</div>
        <div className="dim">Connecting to the hub…</div>
      </div>
    );
  }

  const clubs = snapshot.clubs;
  const activeClub = clubs.find((club) => club.id === activeClubId) ?? null;
  const numbers = shotNumbers(shots);
  const focus = shots.find((s) => s.id === selectedId) ?? shots[0] ?? null;
  const shotsByClub = new Map<string, number>();
  for (const shot of shots) {
    shotsByClub.set(shot.clubId, (shotsByClub.get(shot.clubId) ?? 0) + 1);
  }

  const capture: CaptureProps = {
    clipsByShot,
    framesByShot,
    openClipId,
    openFramesId,
    onOpenClip: (clipId) => {
      setOpenClipId(clipId);
      setOpenFramesId(null);
      setView('impact');
    },
    onOpenFrames: (setId) => {
      setOpenFramesId(setId);
      setOpenClipId(null);
      setView('impact');
    },
  };

  const flashClub = clubs.find((club) => club.id === flash) ?? null;

  const liveView = (
    <LiveView
      shots={shots}
      clubs={clubs}
      numbers={numbers}
      focus={focus}
      following={selectedId === null}
      ballReady={snapshot.ballReady}
      altitudeM={snapshot.environment.altitudeM}
      activeClub={activeClub}
      hiddenCount={hidden.length}
      onSelect={setSelectedId}
    />
  );
  const wallView = (ownWindow: boolean): React.JSX.Element => (
    <WallView
      shots={shots}
      numbers={numbers}
      focus={focus}
      following={selectedId === null}
      onSelect={setSelectedId}
      live={liveView}
      capture={capture}
      earlier={earlier}
      keys={!overlay}
      standalone={ownWindow}
    />
  );

  if (standalone) {
    return <div className="app wall-only">{wallView(true)}</div>;
  }

  return (
    <div className="app">
      <TopBar
        snapshot={snapshot}
        connected={connected}
        view={view}
        onView={setView}
        onHelp={() => setHelp(true)}
        justHit={justHit}
        onJustHit={toggleJustHit}
        onCalibrate={() => send({ cmd: 'openWristCalibration' })}
      />

      {snapshot.wristAlert && (
        <div className="banner bad">
          <span>{snapshot.wristAlert}</span>
          <button onClick={() => send({ cmd: 'dismissWristAlert' })}>
            Dismiss
          </button>
        </div>
      )}
      {snapshot.wristConnection === 'connected' &&
        snapshot.wristCalibration?.calibratedAt === null && (
          <div className="banner">
            <span>
              Wrist sensor on: calibrate it before hitting, or its angles are
              stored empty.
            </span>
            <button
              className="primary"
              onClick={() => send({ cmd: 'openWristCalibration' })}
            >
              Calibrate
            </button>
          </div>
        )}
      {snapshot.wristConnection === 'disconnected' &&
        snapshot.wristCandidates.length > 0 && (
          <div className="banner">
            <span className="dim">Wrist sensors found:</span>
            {snapshot.wristCandidates.map((device) => (
              <button
                key={device.id}
                onClick={() =>
                  send({ cmd: 'connectWrist', deviceId: device.id })
                }
              >
                Connect {device.name ?? device.id}
              </button>
            ))}
          </div>
        )}

      <ClubBar
        snapshot={snapshot}
        activeClub={activeClub}
        now={now}
        onPick={() => setPicking(true)}
        onIntent={setIntent}
        onCall={(call) => send({ cmd: 'setActiveCall', call })}
        onStart={startSession}
        onEnd={() => send({ cmd: 'endSession' })}
      />

      {!justHit && (
        <DayBar
          snapshot={snapshot}
          hiddenCount={hidden.length}
          onShowAfter={(showAfter) => send({ cmd: 'setShowAfter', showAfter })}
          onBall={(ball) => send({ cmd: 'setBall', ball })}
          onReveal={reveal}
          onEndDay={() => send({ cmd: 'endPracticeDay' })}
        />
      )}

      {!justHit && snapshot.trainingDay && (
        <PlanBar
          plan={snapshot.trainingDay}
          visit={snapshot.activeVisit}
          now={now}
          phrases={phrases}
          armed={snapshot.wristArmed}
          onStart={(index) => send({ cmd: 'startVisit', index })}
          onEndVisit={() => send({ cmd: 'endSession' })}
          onWorkVisits={(count) => send({ cmd: 'setWorkVisits', count })}
        />
      )}

      {view === 'live' && !justHit && snapshot.wedgeGame && (
        <ExperimentCard
          game={snapshot.wedgeGame}
          full={false}
          onPredict={(prediction) =>
            send({ cmd: 'predictExperiment', prediction })
          }
          onClose={() => send({ cmd: 'closeExperiment' })}
        />
      )}

      {view === 'live' &&
        !justHit &&
        snapshot.ladderWedges &&
        (snapshot.activeVisit === null ||
          snapshot.activeVisit.kind === 'free') && (
          <LadderCard
            drill={snapshot.drill}
            armed={snapshot.wristArmed}
            wrist={snapshot.wristConnection === 'connected'}
            phrases={phrases}
            onPhrases={setPhrases}
            send={send}
          />
        )}

      {view === 'live' && !justHit && snapshot.focus && (
        <FocusCard
          focus={snapshot.focus}
          full={false}
          onChoose={(cueId) => send({ cmd: 'chooseCue', cueId })}
          onWrite={(text) => send({ cmd: 'writeCue', text })}
          onInHead={(sessionId, answer) =>
            send({ cmd: 'setCueInHead', sessionId, answer })
          }
        />
      )}

      {view === 'live' && guessFor && (
        <GuessCard
          key={guessFor.id}
          shot={guessFor}
          onGuess={(side, depth) =>
            send({ cmd: 'setShotGuess', shotId: guessFor.id, side, depth })
          }
          onSkip={() => setSkippedGuess(guessFor.id)}
        />
      )}

      <main className="main">
        {view === 'live' && liveView}
        {view === 'session' && (
          <SessionView
            shots={shots}
            clubs={clubs}
            numbers={numbers}
            focusId={focus?.id ?? null}
            onSelect={setSelectedId}
            capture={capture}
          />
        )}
        {view === 'impact' && (
          <ImpactView
            shots={shots}
            clubs={clubs}
            numbers={numbers}
            capture={capture}
            keys={!overlay}
          />
        )}
        {view === 'wall' && wallView(false)}
        {view === 'insights' && (
          <InsightsView
            insights={insights}
            recaps={recaps}
            plan={snapshot.trainingDay}
            wedgeGame={snapshot.wedgeGame}
            focus={snapshot.focus}
            strokes={snapshot.strokes}
            focusRefused={snapshot.focusRefused}
            send={send}
          />
        )}
      </main>

      {picking && (
        <ClubPicker
          clubs={clubs}
          activeClubId={activeClubId}
          shotsByClub={shotsByClub}
          onChoose={chooseClub}
          onClose={() => setPicking(false)}
        />
      )}
      {help && <HelpOverlay onClose={() => setHelp(false)} />}
      {snapshot.wristCalibration && (
        <CalibrateOverlay
          calibration={snapshot.wristCalibration}
          onInPosition={() => send({ cmd: 'wristInPosition' })}
          onRestart={() => send({ cmd: 'restartWristCalibration' })}
          onClose={() => send({ cmd: 'closeWristCalibration' })}
        />
      )}
      {flashClub && (
        <div className="club-flash" key={flashClub.id}>
          <span className="club-flash-label">Now hitting</span>
          <span
            className="club-flash-name"
            style={{ color: clubColor(clubs, flashClub.id) }}
          >
            {flashClub.name}
          </span>
        </div>
      )}
    </div>
  );
}
