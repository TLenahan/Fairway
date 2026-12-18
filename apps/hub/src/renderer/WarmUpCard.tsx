import { TrainingDayWire, WarmUpWire } from '../shared/protocol';

const answer = (w: { warmedBy: number | null; enough: boolean }): string => {
  if (!w.enough) return "can't tell yet";
  if (w.warmedBy === null) return 'still short at ball 5';
  if (w.warmedBy === 1) return 'from ball 1';
  return `by ball ${w.warmedBy}`;
};

/**
 * How many balls it takes to warm up (Tim, 17 December): from the 7-iron
 * and driver checks, hit cold, once the baseline is done. Before a round,
 * hit that many balls after your practice swings.
 */
export function WarmUpCard({
  plan,
}: {
  plan: TrainingDayWire | null;
}): React.JSX.Element {
  if (!plan || plan.warmUp === null) {
    return (
      <section className="card dim">
        <h2>Warm-up</h2>
        How many balls you need to warm up is measured on your 7-iron and driver
        checks over the first {plan?.baselineDays ?? 10} practice days
        {plan
          ? ` (${plan.baselineDaysDone} of ${plan.baselineDays} done).`
          : '.'}
      </section>
    );
  }
  const rows: WarmUpWire[] = plan.warmUp;
  return (
    <section className="card warm-up">
      <h2>Warm-up</h2>
      <p className="dim">
        Balls hit cold after your practice swings, compared with balls 6 to 10
        of the same check. Warmed up = within a quarter of your normal spread.
      </p>
      <table>
        <thead>
          <tr>
            <th />
            <th>Together</th>
            {rows[0]?.byClub.map((c) => (
              <th key={c.clubName}>{c.clubName}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => (
            <tr key={w.measure}>
              <td>{w.label}</td>
              <td>
                <strong>{answer(w)}</strong>
              </td>
              {w.byClub.map((c) => (
                <td key={c.clubName}>{answer(c)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
