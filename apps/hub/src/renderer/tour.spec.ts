import {
  atAltitude,
  readPathRange,
  readTour,
  TOUR,
  TOUR_PATH_RANGE,
  tourRowFor,
} from './tour';

describe('tourRowFor', () => {
  it('reads the iron number from the name', () => {
    expect(tourRowFor({ category: 'iron', name: '7 Iron' })).toBe(TOUR.iron7);
    expect(tourRowFor({ category: 'iron', name: 'Mizuno 4i' })).toBe(
      TOUR.iron4,
    );
  });

  it('finds the pitching wedge filed as iron or wedge', () => {
    expect(tourRowFor({ category: 'iron', name: 'PW' })).toBe(TOUR.pw);
    expect(tourRowFor({ category: 'wedge', name: 'Pitching wedge' })).toBe(
      TOUR.pw,
    );
  });

  it('gives no reference where tour publishes none', () => {
    expect(tourRowFor({ category: 'wedge', name: '56° SW' })).toBeNull();
    expect(tourRowFor({ category: 'wood', name: '7 Wood' })).toBeNull();
    expect(tourRowFor({ category: 'putter', name: 'Putter' })).toBeNull();
  });

  it('maps driver, woods and hybrids', () => {
    expect(tourRowFor({ category: 'driver', name: 'Big stick' })).toBe(
      TOUR.driver,
    );
    expect(tourRowFor({ category: 'wood', name: '3 Wood' })).toBe(TOUR.wood3);
    expect(tourRowFor({ category: 'hybrid', name: '4H' })).toBe(TOUR.hybrid);
  });
});

describe('readTour', () => {
  it('calls spin near the tour 7 iron a match, centred', () => {
    const reading = readTour('spinRpm', 7100, TOUR.iron7);
    expect(reading?.grade).toBe('match');
    expect(reading?.direction).toBe('on');
    expect(reading?.position).toBeCloseTo(0.5, 2);
  });

  it('grades low spin a bit low, then way low', () => {
    expect(readTour('spinRpm', 5800, TOUR.iron7)).toMatchObject({
      grade: 'near',
      direction: 'low',
    });
    expect(readTour('spinRpm', 4000, TOUR.iron7)).toMatchObject({
      grade: 'far',
      direction: 'low',
    });
  });

  it('uses absolute windows for angles', () => {
    expect(readTour('launchDeg', 18.5, TOUR.iron7)?.grade).toBe('near');
    expect(readTour('launchDeg', 22, TOUR.iron7)).toMatchObject({
      grade: 'far',
      direction: 'high',
    });
  });

  it('keeps the marker on the bar however far off', () => {
    const reading = readTour('spinRpm', 40000, TOUR.iron7);
    expect(reading?.position).toBeLessThanOrEqual(1);
    expect(reading?.position).toBeGreaterThan(0.9);
  });

  it('places a near reading between the match and far bands', () => {
    const reading = readTour('launchDeg', 16.3 - 2.5, TOUR.iron7);
    expect(reading?.position).toBeGreaterThan(0.15);
    expect(reading?.position).toBeLessThan(0.35);
  });

  it('reads nothing without a value or a reference', () => {
    expect(readTour('spinRpm', null, TOUR.iron7)).toBeNull();
    expect(readTour('spinRpm', 7000, null)).toBeNull();
  });
});

describe('atAltitude', () => {
  it('leaves sea level alone', () => {
    expect(atAltitude(TOUR.iron7, 0)).toEqual(TOUR.iron7);
  });

  it('lengthens carry and height in thin air, nothing else', () => {
    const high = atAltitude(TOUR.iron7, 1829);
    expect(high.carryYd).toBeCloseTo(172 * 1.09, 0);
    expect(high.heightYd).toBeGreaterThan(TOUR.iron7.heightYd);
    expect(high.spinRpm).toBe(TOUR.iron7.spinRpm);
    expect(high.launchDeg).toBe(TOUR.iron7.launchDeg);
  });
});

describe('readPathRange', () => {
  const irons = TOUR_PATH_RANGE.iron;

  it('calls a path inside the iron range on tour, labelled as a range', () => {
    const reading = readPathRange(1.5, irons);
    expect(reading).toMatchObject({ grade: 'match', direction: 'on' });
    expect(reading?.caption).toBe('tour range -2° to +2°');
    expect(reading?.title).toContain('not an average');
  });

  it('grades a path just outside the range a bit off, far outside way off', () => {
    expect(readPathRange(3.4, irons)).toMatchObject({
      grade: 'near',
      direction: 'high',
    });
    expect(readPathRange(-6, irons)).toMatchObject({
      grade: 'far',
      direction: 'low',
    });
  });

  it('centres the driver window on its in-to-out range', () => {
    expect(readPathRange(1.5, TOUR_PATH_RANGE.driver)?.position).toBeCloseTo(
      0.5,
      5,
    );
    expect(readPathRange(-0.5, TOUR_PATH_RANGE.driver)?.direction).toBe('low');
  });

  it('draws nothing without a path or a range for the category', () => {
    expect(readPathRange(null, irons)).toBeNull();
    expect(readPathRange(1, TOUR_PATH_RANGE.wedge)).toBeNull();
  });
});
