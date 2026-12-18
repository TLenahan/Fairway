import { ARROWS, ArrowStyle, leanOf, magnitude } from './format';

/**
 * A left/right reading with its arrow. Both sides always keep a slot the
 * arrow's width, so the number stays centred in the same place whichever way
 * it leans, or when it is level.
 */
export function LeanValue({
  value,
  unit = '',
  scale = 1,
  digits = 1,
  arrows = 'flat',
  unitClassName,
}: {
  value: number | null;
  unit?: string;
  scale?: number;
  digits?: number;
  /** diagonal for club path and face */
  arrows?: ArrowStyle;
  /** set to style the unit apart from the number, as the big tiles do */
  unitClassName?: string;
}): React.JSX.Element {
  const lean = leanOf(value, scale, digits);
  const shown = magnitude(value, scale, digits);
  return (
    <span className="lean-value">
      <span className="lean-arrow" aria-hidden={lean !== 'left'}>
        {lean === 'left' ? ARROWS[arrows].left : ''}
      </span>
      <span className="lean-number">
        {shown}
        {value !== null && unit !== '' && (
          <span className={unitClassName}>{unit}</span>
        )}
      </span>
      <span className="lean-arrow" aria-hidden={lean !== 'right'}>
        {lean === 'right' ? ARROWS[arrows].right : ''}
      </span>
    </span>
  );
}
