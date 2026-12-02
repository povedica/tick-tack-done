// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Countdown } from './api';
import { CountdownCard } from './CountdownCard';

vi.hoisted(() => {
  const store = new Map<string, string>([['tick-tack-done.locale', 'es']]);
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: () => undefined,
    },
    configurable: true,
  });
});

function card(countdown: Countdown) {
  render(
    <CountdownCard
      countdown={countdown}
      archived={false}
      menuOpen={false}
      onToggleMenu={() => undefined}
      onCloseMenu={() => undefined}
      onEdit={() => undefined}
      onArchive={() => undefined}
      onDelete={() => undefined}
      onPin={() => undefined}
    />,
  );
}

const base: Countdown = {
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
  days: 19,
  kind: 'since',
  effectiveDate: '2026-11-13',
  reminders: [],
};

afterEach(cleanup);

it('#222: la tarjeta dice cuántos días faltan o han pasado', () => {
  card(base);
  expect(screen.getByText('Han pasado 19 días · 13 nov 2026')).toBeTruthy();
  cleanup();
  card({ ...base, kind: 'until', days: 3, effectiveDate: '2026-12-31', targetDate: '2026-12-31' });
  expect(screen.getByText('Faltan 3 días · 31 dic 2026')).toBeTruthy();
});
