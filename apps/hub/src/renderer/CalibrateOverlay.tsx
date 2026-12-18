import { WristCalibrationWire } from '../shared/protocol';
import { useKeys } from './use-keys';

const pct = (fraction: number): string =>
  `${Math.max(0, Math.min(100, fraction * 100))}%`;

/**
 * The wrist calibration, the phone app's two steps on the hub's screen:
 * hold the lead arm out flat, then slowly raise the forearm. Run at every
 * strap-on (training design §10 row 13).
 */
export function CalibrateOverlay({
  calibration,
  onInPosition,
  onRestart,
  onClose,
}: {
  calibration: WristCalibrationWire;
  onInPosition(): void;
  onRestart(): void;
  onClose(): void;
}): React.JSX.Element | null {
  const capture = calibration.capture;
  useKeys((event) => {
    if (event.key === 'Escape') {
      onClose();
      return true;
    }
    if (event.key === 'Enter' && capture?.stage === 'position') {
      onInPosition();
      return true;
    }
    return false;
  });
  if (capture === null) return null;

  return (
    <div className="overlay">
      <div className="help calibrate">
        <h1>Calibrate the wrist sensor</h1>

        {capture.stage === 'position' && (
          <>
            <p>
              <b>1 · Get in position.</b> Lead arm straight out in front,
              forearm level. Make a fist with a flat top: wrist flat and in line
              with the forearm.
            </p>
            <button className="primary" onClick={onInPosition}>
              It&apos;s in position <kbd>Enter</kbd>
            </button>
          </>
        )}

        {capture.stage === 'flat' && (
          <>
            <p>
              <b>Hold still.</b> Capturing the flat position…
            </p>
            <div className="meter">
              <div style={{ width: pct(capture.flatProgress) }} />
            </div>
          </>
        )}

        {capture.stage === 'raise' && (
          <>
            <p>
              <b>2 · Slowly raise your forearm</b> about 30–45°. Elbow still,
              wrist flat, no twisting or drifting sideways.
            </p>
            <div className="big-number">{Math.round(capture.liftDeg)}°</div>
            <div className="meter">
              <div style={{ width: pct(capture.raiseProgress) }} />
            </div>
          </>
        )}

        {capture.stage === 'failed' && (
          <>
            <p className="bad">That capture didn&apos;t pass.</p>
            <ul>
              {capture.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
            <button className="primary" onClick={onRestart}>
              Try again
            </button>
          </>
        )}

        {capture.stage === 'done' && (
          <>
            <p className="good">
              Calibrated. Check it: cup your wrist (extension goes up), then bow
              it (extension goes down).
            </p>
            {capture.liveAngles && (
              <div className="calibrate-angles">
                {['Extension', 'Deviation', 'Rotation'].map((label, i) => (
                  <div key={label}>
                    <span className="bar-label">{label}</span>
                    <span className="big-number">
                      {Math.round(capture.liveAngles?.[i] ?? 0)}°
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="calibrate-actions">
              <button onClick={onRestart}>Redo</button>
              <button className="primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}

        {capture.stage !== 'done' && (
          <button className="calibrate-cancel" onClick={onClose}>
            Cancel <kbd>Esc</kbd>
          </button>
        )}
      </div>
    </div>
  );
}
