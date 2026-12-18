import { HubSnapshot } from '../shared/protocol';

export type View = 'live' | 'session' | 'impact' | 'wall' | 'insights';

export const VIEWS: { view: View; label: string; key: string }[] = [
  { view: 'live', label: 'Live', key: '1' },
  { view: 'session', label: 'Session', key: '2' },
  { view: 'impact', label: 'Impact', key: '3' },
  { view: 'insights', label: 'Insights', key: '4' },
  { view: 'wall', label: 'Wall', key: '5' },
];

/** Fairway's mark: a ball and the arc it is about to fly. */
export function Mark({ size = 26 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M4 27 C 9 9, 21 4, 29 9"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="6" cy="25" r="4.2" fill="var(--text)" />
    </svg>
  );
}

const tone = (state: string): string =>
  state === 'connected'
    ? 'ok'
    : ['connecting', 'discovering', 'scanning'].includes(state)
      ? 'busy'
      : state === 'error' || state === 'localNetworkDenied'
        ? 'bad'
        : 'off';

function Status({
  label,
  state,
  detail,
}: {
  label: string;
  state: string;
  detail: string | null;
}): React.JSX.Element {
  return (
    <span className={`status ${tone(state)}`} title={`${label} ${state}`}>
      <span className="dot" />
      <span className="status-label">{label}</span>
      <span className="status-detail">{detail ?? state}</span>
    </span>
  );
}

export function TopBar({
  snapshot,
  connected,
  view,
  onView,
  onHelp,
  justHit,
  onJustHit,
  onCalibrate,
}: {
  snapshot: HubSnapshot;
  connected: boolean;
  view: View;
  onView(view: View): void;
  onHelp(): void;
  /** just hitting balls: the practice cards are hidden */
  justHit: boolean;
  onJustHit(): void;
  onCalibrate(): void;
}): React.JSX.Element {
  const s = snapshot;
  return (
    <header className="top-bar">
      <div className="brand">
        <Mark />
        <span className="wordmark">FAIRWAY</span>
      </div>
      <nav className="tabs">
        {VIEWS.map((tab) => (
          <button
            key={tab.view}
            className={`tab${tab.view === view ? ' active' : ''}`}
            onClick={() => onView(tab.view)}
          >
            {tab.label}
            <kbd>{tab.key}</kbd>
          </button>
        ))}
      </nav>
      <div className="statuses">
        {!connected && (
          <span className="status bad">
            <span className="dot" />
            <span className="status-label">Hub link lost</span>
          </span>
        )}
        <Status
          label="EYE MINI"
          state={s.connection}
          detail={s.connection === 'connected' && s.device ? s.device.ip : null}
        />
        <Status
          label="Wrist"
          state={s.wristConnection}
          detail={
            s.wristConnection === 'connected' && s.wristBatteryPercent !== null
              ? `${s.wristBatteryPercent}%`
              : null
          }
        />
        {s.wristConnection === 'connected' && s.wristCalibration && (
          <button
            className="compact"
            onClick={onCalibrate}
            title="Calibrate the wrist sensor (do it at every strap-on)"
          >
            {s.wristCalibration.calibratedAt === null
              ? 'Calibrate wrist'
              : 'Recalibrate'}
          </button>
        )}
        <span className="dim env" title="altitude the flight model uses">
          {Math.round(s.environment.altitudeM)} m alt
        </span>
        <button
          className={`compact${justHit ? ' on' : ''}`}
          onClick={onJustHit}
          aria-pressed={justHit}
          title="Just hit balls: hide the practice cards (J)"
        >
          Just hit
        </button>
        <span className={`ready${s.ballReady ? ' on' : ''}`}>
          {s.ballReady ? 'Ball ready' : 'No ball'}
        </span>
        <button
          className="icon-button"
          onClick={onHelp}
          title="Keyboard shortcuts (?)"
        >
          ?
        </button>
      </div>
    </header>
  );
}
