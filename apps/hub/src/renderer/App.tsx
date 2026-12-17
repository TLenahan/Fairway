import { useEffect, useRef, useState } from 'react';

import type { ShotIntent } from '@golf/types';

import { ClubBar, INTENTS } from './ClubBar';
import { ClubPicker } from './ClubPicker';
import { clubColor, shotNumbers } from './clubs';
import { HelpOverlay } from './HelpOverlay';
import { ImpactView } from './ImpactView';
import { InsightsView } from './InsightsView';
import { LiveView } from './LiveView';
import { SessionView } from './SessionView';
import { CaptureProps } from './ShotTable';
import { Mark, TopBar, View, VIEWS } from './TopBar';
import { activeBlocks } from './TrainingPanel';
import { useClips, useImpactFrames } from './use-captures';
import { isLive, useHub, useNow } from './use-hub';
import { useInsights, useRecaps } from './use-insights';
import { useKeys } from './use-keys';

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [help, setHelp] = useState(false);
  const [openFramesId, setOpenFramesId] = useState<string | null>(null);
  const [openClipId, setOpenClipId] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const shots = snapshot?.shots ?? [];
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

  const overlay = picking || help;
  const live = isLive(snapshot);
  const session = snapshot?.session ?? null;
  const locked = live && session?.focusClubId != null;

  const startSession = (): void => {
    if (!snapshot || activeClubId === null || live) return;
    send({
      cmd: 'startSession',
      intent: snapshot.activeIntent,
      focusClubId: activeClubId,
    });
  };

  const chooseClub = (clubId: string): void => {
    setPicking(false);
    if (!snapshot) return;
    if (locked) {
      send({ cmd: 'endSession' });
      send({
        cmd: 'startSession',
        intent: snapshot.activeIntent,
        focusClubId: clubId,
      });
    } else {
      send({ cmd: 'selectClub', clubId });
    }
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
      case 'Escape':
      case 'l':
      case 'L':
        setSelectedId(null);
        return true;
      case 'ArrowLeft':
        if (view === 'impact') return false;
        step(-1);
        return true;
      case 'ArrowRight':
        if (view === 'impact') return false;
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
  const block =
    activeBlocks(insights?.blocks ?? []).find(
      (b) => b.club_id === activeClubId && b.intent === snapshot.activeIntent,
    ) ?? null;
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

  return (
    <div className="app">
      <TopBar
        snapshot={snapshot}
        connected={connected}
        view={view}
        onView={setView}
        onHelp={() => setHelp(true)}
      />

      {snapshot.wristAlert && (
        <div className="banner bad">
          <span>{snapshot.wristAlert}</span>
          <button onClick={() => send({ cmd: 'dismissWristAlert' })}>
            Dismiss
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
        onStart={startSession}
        onEnd={() => send({ cmd: 'endSession' })}
      />

      <main className="main">
        {view === 'live' && (
          <LiveView
            shots={shots}
            clubs={clubs}
            numbers={numbers}
            focus={focus}
            following={selectedId === null}
            ballReady={snapshot.ballReady}
            altitudeM={snapshot.environment.altitudeM}
            activeClub={activeClub}
            block={block}
            onSelect={setSelectedId}
          />
        )}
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
        {view === 'insights' && (
          <InsightsView insights={insights} recaps={recaps} clubs={clubs} />
        )}
      </main>

      {picking && (
        <ClubPicker
          clubs={clubs}
          activeClubId={activeClubId}
          switching={locked}
          sessionShots={shots.filter((s) => !s.discarded).length}
          shotsByClub={shotsByClub}
          onChoose={chooseClub}
          onClose={() => setPicking(false)}
        />
      )}
      {help && <HelpOverlay onClose={() => setHelp(false)} />}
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
