import { describe, expect, it } from 'vitest';
import { formatClock, formatDuration, formatKm, formatPercent } from './format';

describe('数字の見せ方', () => {
  it('距離・時間・踏破率・時刻', () => {
    expect(formatKm(1234)).toBe('1.23km');
    expect(formatKm(12_345)).toBe('12.3km');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
    expect(formatDuration(-5)).toBe('0:00');
    expect(formatPercent(37.4)).toBe('37.4%');
    expect(formatClock(new Date(2026, 0, 1, 7, 5).getTime())).toBe('7:05');
  });
});
