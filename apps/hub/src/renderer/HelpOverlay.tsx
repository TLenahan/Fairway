import { useKeys } from './use-keys';

const SHORTCUTS: [string, string][] = [
  ['1 – 4', 'Live · Session · Impact · Insights'],
  ['C', 'Change club'],
  ['I', 'Cycle the called shape: stock → draw → fade'],
  ['Enter', 'Start a session on the club in hand'],
  ['← →', 'Older / newer shot (Live, Session) · frame (Impact)'],
  ['L or Esc', 'Back to the latest shot'],
  ['Space', 'Play / pause impact frames'],
  ['[ ]', 'Newer / older shot with captures (Impact)'],
  ['?', 'This list'],
];

export function HelpOverlay({
  onClose,
}: {
  onClose(): void;
}): React.JSX.Element {
  useKeys((event) => {
    if (event.key === 'Escape' || event.key === '?') {
      onClose();
      return true;
    }
    return false;
  });
  return (
    <div className="overlay" onClick={onClose}>
      <div className="help" onClick={(e) => e.stopPropagation()}>
        <h1>Keyboard</h1>
        <dl>
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="help-row">
              <dt>
                <kbd>{keys}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
