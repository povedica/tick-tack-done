import { describe, expect, it } from 'vitest';
import {
  autoArchiveWaiverForUnarchive,
  countdownDaysLabel,
  countdownExpiresWithoutRepeat,
  nextCountdownOccurrence,
  shouldAutoArchiveCountdown,
} from './countdowns.js';

describe('countdowns', () => {
  it('RF-2411: computes future, today and past labels using civil dates', () => {
    expect(
      countdownDaysLabel(
        { targetDate: '2026-10-20', repeatRule: 'none', dayMode: 'standard' },
        '2026-10-19',
        'Europe/Madrid',
      ),
    ).toMatchObject({ kind: 'until', days: 1 });
    expect(
      countdownDaysLabel(
        { targetDate: '2026-10-19', repeatRule: 'none', dayMode: 'standard' },
        '2026-10-19',
        'Europe/Madrid',
      ),
    ).toMatchObject({ kind: 'today', days: 0 });
    expect(
      countdownDaysLabel(
        { targetDate: '2026-10-18', repeatRule: 'none', dayMode: 'plus_one' },
        '2026-10-19',
        'Europe/Madrid',
      ),
    ).toMatchObject({ kind: 'since', days: 2 });
  });

  it('RF-2413: handles February 29 birthdays and monthly last days', () => {
    expect(
      nextCountdownOccurrence('2024-02-29', 'yearly', 'standard', '2025-03-01', 'Europe/Madrid'),
    ).toBe('2026-02-28');
    expect(
      nextCountdownOccurrence('2026-01-31', 'monthly', 'standard', '2026-02-01', 'Europe/Madrid'),
    ).toBe('2026-02-28');
  });

  it('#222: a non-repeating countdown archives the day after its date, not on the day', () => {
    const base = {
      type: 'countdown' as const,
      repeatRule: 'none' as const,
      targetDate: '2026-11-13',
      waivedTargetDate: null,
    };
    expect(shouldAutoArchiveCountdown({ ...base, today: '2026-11-14' })).toBe(true);
    expect(shouldAutoArchiveCountdown({ ...base, today: '2026-12-02' })).toBe(true);
    expect(countdownExpiresWithoutRepeat({ ...base, today: '2026-11-14' })).toBe(true);
    expect(shouldAutoArchiveCountdown({ ...base, today: '2026-11-13' })).toBe(false);
    expect(shouldAutoArchiveCountdown({ ...base, today: '2026-11-12' })).toBe(false);
  });

  it('#222: repeating countdowns and other types are not archived', () => {
    for (const repeatRule of ['daily', 'weekly', 'monthly', 'yearly'] as const) {
      expect(
        shouldAutoArchiveCountdown({
          type: 'countdown',
          repeatRule,
          targetDate: '2026-11-13',
          today: '2026-12-02',
          waivedTargetDate: null,
        }),
      ).toBe(false);
    }
    for (const type of ['anniversary', 'birthday', 'holiday'] as const) {
      expect(
        shouldAutoArchiveCountdown({
          type,
          repeatRule: 'none',
          targetDate: '2026-11-13',
          today: '2026-12-02',
          waivedTargetDate: null,
        }),
      ).toBe(false);
    }
  });

  it('#222: rejects a date that is not a civil day', () => {
    expect(() =>
      shouldAutoArchiveCountdown({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '13/11/2026',
        today: '2026-12-02',
        waivedTargetDate: null,
      }),
    ).toThrow('invalid_countdown_date');
    expect(() =>
      countdownExpiresWithoutRepeat({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '2026-11-13',
        today: 'hoy',
      }),
    ).toThrow('invalid_countdown_date');
    expect(() =>
      shouldAutoArchiveCountdown({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '2026-11-13',
        today: '2026-12-02',
        waivedTargetDate: 'nope',
      }),
    ).toThrow('invalid_countdown_date');
  });

  it('#222: unarchiving a past date waives that date and does not loop', () => {
    expect(
      autoArchiveWaiverForUnarchive({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '2026-11-13',
        today: '2026-12-02',
      }),
    ).toBe('2026-11-13');
    expect(
      autoArchiveWaiverForUnarchive({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '2026-12-25',
        today: '2026-12-02',
      }),
    ).toBeNull();
    expect(
      shouldAutoArchiveCountdown({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '2026-11-13',
        today: '2026-12-02',
        waivedTargetDate: '2026-11-13',
      }),
    ).toBe(false);
    expect(
      shouldAutoArchiveCountdown({
        type: 'countdown',
        repeatRule: 'none',
        targetDate: '2026-11-01',
        today: '2026-12-02',
        waivedTargetDate: '2026-11-13',
      }),
    ).toBe(true);
  });

  it('RF-2412: resolves a recurring countdown to today or its next occurrence', () => {
    expect(
      nextCountdownOccurrence('2026-10-19', 'yearly', 'standard', '2026-10-19', 'Europe/Madrid'),
    ).toBe('2026-10-19');
    expect(
      nextCountdownOccurrence('2026-10-19', 'yearly', 'standard', '2026-10-20', 'Europe/Madrid'),
    ).toBe('2027-10-19');
  });
});
