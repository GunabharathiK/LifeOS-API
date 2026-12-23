import { describe, expect, it } from 'vitest';
import { expand } from '../../src/modules/tasks/recurrence.js';
import { addDays, instantOf, isDateKey, monthRange, startOfWeek, todayKey } from '../../src/shared/dates.js';

const task = (date, recurrence) => ({ date, recurrence });
describe('recurrence', () => {
  it('one-off', () => expect(expand(task('2026-01-05'), '2026-01-01', '2026-01-31')).toEqual(['2026-01-05']));
  it('daily with an interval and an end date', () =>
    expect(expand(task('2026-01-01', { freq: 'daily', interval: 3, until: '2026-01-09' }), '2026-01-01', '2026-01-31')).toEqual(['2026-01-01', '2026-01-04', '2026-01-07']));
  it('selected weekdays', () =>
    expect(expand(task('2026-01-07', { freq: 'weekly', weekdays: [1, 3] }), '2026-01-01', '2026-01-19')).toEqual(['2026-01-07', '2026-01-12', '2026-01-14', '2026-01-19']));
  it('every second week counts Monday-based weeks', () =>
    expect(expand(task('2026-01-07', { freq: 'weekly', interval: 2, weekdays: [0, 3] }), '2026-01-01', '2026-01-31')).toEqual(['2026-01-07', '2026-01-11', '2026-01-21', '2026-01-25']));
  it('monthly on the 31st uses the last day of short months', () =>
    expect(expand(task('2026-01-31', { freq: 'monthly' }), '2026-01-01', '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']));
  it('specific dates', () =>
    expect(expand(task('2026-01-01', { freq: 'dates', dates: ['2026-02-02', '2026-01-10'] }), '2026-01-01', '2026-02-28')).toEqual(['2026-01-10', '2026-02-02']));
});
describe('dates', () => {
  it('uses the user timezone for today', () => {
    const now = new Date('2026-01-01T20:00:00Z');
    expect(todayKey('Asia/Kolkata', now)).toBe('2026-01-02');
    expect(todayKey('UTC', now)).toBe('2026-01-01');
    expect(instantOf('2026-01-02', '08:00', 'Asia/Kolkata').toISOString()).toBe('2026-01-02T02:30:00.000Z');
  });
  it('does calendar arithmetic', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(startOfWeek('2026-01-04')).toBe('2025-12-29');
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(isDateKey('2026-02-30')).toBe(false);
  });
});
