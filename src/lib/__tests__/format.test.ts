import { describe, expect, test } from '@jest/globals';

import { daysBetween, dayKey, formatBytes, formatDuration, monthKey, parseMonthKey, splitBytes } from '../format';

describe('format', () => {
  test('formatBytes uses decimal units', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(-5)).toBe('0 MB');
    expect(formatBytes(NaN)).toBe('0 MB');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(18_900_000)).toBe('18.9 MB');
    expect(formatBytes(250_000_000)).toBe('250 MB');
    expect(formatBytes(1_500_000_000)).toBe('1.50 GB');
  });

  test('splitBytes', () => {
    expect(splitBytes(18_900_000)).toEqual(['18.9', 'MB']);
  });

  test('formatDuration', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });

  test('month keys round-trip', () => {
    const ts = new Date(2024, 10, 3).getTime();
    expect(monthKey(ts)).toBe('2024-11');
    expect(parseMonthKey('2024-11')).toEqual({ year: 2024, month: 11 });
    expect(parseMonthKey('2024-13')).toBeNull();
    expect(parseMonthKey('nope')).toBeNull();
  });

  test('daysBetween handles month and DST boundaries', () => {
    expect(daysBetween('2025-01-31', '2025-02-01')).toBe(1);
    expect(daysBetween('2025-03-08', '2025-03-10')).toBe(2);
    expect(daysBetween('2025-10-25', '2025-10-27')).toBe(2);
    expect(daysBetween(dayKey(new Date(2025, 0, 1).getTime()), '2025-01-01')).toBe(0);
  });
});
