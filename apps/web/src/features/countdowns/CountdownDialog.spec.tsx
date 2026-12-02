// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Countdown } from './api';
import { CountdownDialog } from './CountdownDialog';

vi.mock('../../components/DatePopover', () => ({
  DatePopover: () => null,
}));
vi.hoisted(() => {
  const store = new Map<string, string>([['tick-tack-done.locale', 'es']]);
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
    configurable: true,
  });
});

const countdown: Countdown = {
  id: 'cd',
  title: 'Viene Primo Carlos',
  type: 'countdown',
  emoji: null,
  targetDate: '2026-11-13',
  repeatRule: 'none',
  dayMode: 'standard',
  color: null,
  notes: null,
  showInSidebar: true,
  showInSmartList: true,
  pinned: false,
  archivedAt: null,
  days: 1,
  kind: 'until',
  effectiveDate: '2026-11-13',
  reminders: [],
};

afterEach(cleanup);

it('#222: el diálogo de edición muestra la fecha una sola vez', () => {
  render(
    <CountdownDialog
      type="countdown"
      countdown={countdown}
      onClose={() => undefined}
      onSave={() => undefined}
    />,
  );
  const field = screen.getByLabelText('Fecha');
  expect(field.tagName).toBe('INPUT');
  expect((field as HTMLInputElement).value).toBe('13/11/2026');
  const opener = screen.getByRole('button', { name: 'Abrir calendario' });
  expect(opener.textContent ?? '').not.toContain('13/11/2026');
  expect(screen.queryAllByText('13/11/2026')).toHaveLength(0);
});
