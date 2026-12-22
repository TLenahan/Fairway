import { formatDuration, hourlyRate, sessionCost, streamGbPerHour } from './cost';

describe('cost', () => {
  it('prices an hour of g4dn.xlarge with its public IP', () => {
    expect(sessionCost(3_600_000, 0.71, 0).computeUsd).toBeCloseTo(0.715, 6);
  });

  it('charges egress per GB', () => {
    const cost = sessionCost(0, 0.71, 18e9);
    expect(cost.egressGb).toBe(18);
    expect(cost.egressUsd).toBeCloseTo(1.62, 6);
  });

  it('shows why the Parsec bitrate matters: 40 Mbps is 18 GB/h', () => {
    expect(streamGbPerHour(40)).toBeCloseTo(18, 6);
    expect(streamGbPerHour(15)).toBeCloseTo(6.75, 6);
  });

  it('uses an override before the table, and admits unknown types', () => {
    expect(hourlyRate('g4dn.xlarge')).toBe(0.71);
    expect(hourlyRate('g4dn.xlarge', 0.9)).toBe(0.9);
    expect(hourlyRate('p5.48xlarge')).toBeNull();
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00:00');
    expect(formatDuration(3_723_000)).toBe('1:02:03');
    expect(formatDuration(-5)).toBe('0:00:00');
  });
});
