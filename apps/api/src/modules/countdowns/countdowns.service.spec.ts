import { describe, expect, it, vi } from 'vitest';
import { DomainEvent } from '../../events/domain-events.js';
import { CountdownsService } from './countdowns.service.js';
import type { AuthUser } from '../../auth/auth-user.js';

const user = { id: 'owner', timeZone: 'Europe/Madrid', tokenId: null } as AuthUser;
function row(id: string, date: string, pinned = false) {
  return {
    id,
    ownerId: user.id,
    title: id,
    targetDate: new Date(`${date}T00:00:00Z`),
    type: 'countdown',
    repeatRule: 'none',
    dayMode: 'standard',
    pinned,
    sortOrder: 0,
    emoji: null,
    notes: null,
    color: null,
    archivedAt: null,
    deletedAt: null,
    showInSidebar: true,
    showInSmartList: true,
    reminders: [],
  };
}

describe('RF-2431 countdown pagination', () => {
  it('RF-2404: paginates the computed pin/date order without duplicates and scopes cursors', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        row('late', '2099-12-31'),
        row('near', '2099-01-01'),
        row('pinned', '2099-06-01', true),
      ]);
    const service = new CountdownsService(
      { countdown: { findMany } } as never,
      {} as never,
      {} as never,
    );
    const first = await service.list(user, false, undefined, { limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual(['pinned', 'near']);
    expect(first.next_cursor).not.toBeNull();
    if (first.next_cursor === null) throw new Error('missing next cursor');
    const second = await service.list(user, false, undefined, {
      limit: 2,
      cursor: first.next_cursor,
    });
    expect(second.items.map((item) => item.id)).toEqual(['late']);
    expect(second.next_cursor).toBeNull();
    await expect(
      service.list(user, true, undefined, { limit: 2, cursor: first.next_cursor }),
    ).rejects.toThrow('cursor is invalid');
    await expect(
      service.list({ ...user, id: 'other' }, false, undefined, {
        limit: 2,
        cursor: first.next_cursor,
      }),
    ).rejects.toThrow('cursor is invalid');
    await expect(
      service.list(user, false, undefined, { limit: 2, cursor: 'invalid' }),
    ).rejects.toThrow('cursor is invalid');
    await expect(service.list(user, false, undefined, { limit: 0 })).rejects.toThrow('limit');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId: user.id, deletedAt: null, archivedAt: null } }),
    );
  });

  it('RF-2434: filters due dates before pagination and retains unpaged callers', async () => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: user.timeZone }).format(new Date());
    const service = new CountdownsService(
      {
        countdown: {
          findMany: vi.fn().mockResolvedValue([row('today', today), row('later', '2099-12-31')]),
        },
      } as never,
      {} as never,
      {} as never,
    );
    expect((await service.list(user, false, 0, { limit: 1 })).items.map((item) => item.id)).toEqual(
      ['today'],
    );
    expect((await service.list(user, false)).items).toHaveLength(2);
  });
});

function stored(date: string, extra: Record<string, unknown> = {}) {
  return {
    id: 'cd',
    ownerId: user.id,
    title: 'Viene Primo Carlos',
    targetDate: new Date(`${date}T00:00:00.000Z`),
    type: 'countdown' as const,
    repeatRule: 'none' as const,
    dayMode: 'standard' as const,
    pinned: false,
    sortOrder: 0,
    emoji: null,
    notes: 'nota',
    color: null,
    archivedAt: null as Date | null,
    autoArchiveWaivedDate: null as Date | null,
    deletedAt: null,
    showInSidebar: true,
    showInSmartList: true,
    reminders: [] as [],
    ...extra,
  };
}

function serviceWith(
  tx: object,
  events: { type: string; data?: unknown; actor?: unknown }[],
  idempotency?: {
    run: (input: { execute: (client: object) => Promise<unknown> }) => Promise<unknown>;
  },
) {
  return new CountdownsService(
    { $transaction: (fn: (client: object) => Promise<unknown>) => fn(tx) } as never,
    {
      record: vi.fn((_client: unknown, actor: unknown, event: { type: string; data?: unknown }) => {
        events.push({ type: event.type, data: event.data, actor });
      }),
    } as never,
    (idempotency ?? {}) as never,
  );
}

describe('#222 automatic archive of expired countdowns', () => {
  it('#222: unarchiving a past countdown keeps the data and waives that date', async () => {
    const current = stored('2020-01-01');
    let written: Record<string, unknown> = {};
    const events: { type: string }[] = [];
    const service = serviceWith(
      {
        countdown: {
          findFirst: vi.fn().mockResolvedValue(current),
          update: vi.fn((args: { data: Record<string, unknown> }) => {
            written = args.data;
            return { ...current, ...args.data, reminders: [] };
          }),
        },
        reminderDelivery: { deleteMany: vi.fn() },
      },
      events,
    );
    const body = await service.archive(user, 'cd', false);
    expect(written.archivedAt).toBeNull();
    expect(written.autoArchiveWaivedDate).toEqual(new Date('2020-01-01T00:00:00.000Z'));
    expect(body).toMatchObject({
      title: 'Viene Primo Carlos',
      target_date: '2020-01-01',
      notes: 'nota',
      archived_at: null,
    });
    expect(events.map((event) => event.type)).toEqual([DomainEvent.countdownUnarchived]);
  });

  it('#222: unarchiving a future countdown clears any waiver', async () => {
    const current = stored('2099-01-01', {
      autoArchiveWaivedDate: new Date('2020-01-01T00:00:00.000Z'),
    });
    let written: Record<string, unknown> = {};
    const service = serviceWith(
      {
        countdown: {
          findFirst: vi.fn().mockResolvedValue(current),
          update: vi.fn((args: { data: Record<string, unknown> }) => {
            written = args.data;
            return { ...current, ...args.data, reminders: [] };
          }),
        },
        reminderDelivery: { deleteMany: vi.fn() },
      },
      [],
    );
    await service.archive(user, 'cd', false);
    expect(written.autoArchiveWaivedDate).toBeNull();
  });

  it('#222: a title edit of a restored countdown does not archive it again', async () => {
    const current = stored('2020-01-01', {
      autoArchiveWaivedDate: new Date('2020-01-01T00:00:00.000Z'),
    });
    let written: Record<string, unknown> = {};
    const events: { type: string }[] = [];
    const service = serviceWith(
      {
        countdown: {
          findFirst: vi.fn().mockResolvedValue(current),
          update: vi.fn((args: { data: Record<string, unknown> }) => {
            written = args.data;
            return { ...current, title: 'Sigue aquí', ...args.data, reminders: [] };
          }),
        },
        reminderDelivery: { deleteMany: vi.fn() },
        countdownReminder: { deleteMany: vi.fn() },
      },
      events,
    );
    const body = await service.update(user, 'cd', { title: 'Sigue aquí' });
    expect(written).toMatchObject({ title: 'Sigue aquí' });
    expect(written.archivedAt).toBeUndefined();
    expect(body.archived_at).toBeNull();
    expect(body.notes).toBe('nota');
    expect(events.map((event) => event.type)).toEqual([DomainEvent.countdownUpdated]);
  });

  it('#222: changing the date of a restored countdown arms archive for the new date', async () => {
    const current = stored('2020-01-01', {
      autoArchiveWaivedDate: new Date('2020-01-01T00:00:00.000Z'),
    });
    let written: Record<string, unknown> = {};
    const events: { type: string; data?: { reason?: string } }[] = [];
    const service = serviceWith(
      {
        countdown: {
          findFirst: vi.fn().mockResolvedValue(current),
          update: vi.fn((args: { data: Record<string, unknown> }) => {
            written = args.data;
            return { ...current, ...args.data, reminders: [] };
          }),
        },
        reminderDelivery: { deleteMany: vi.fn() },
        countdownReminder: { deleteMany: vi.fn() },
      },
      events,
    );
    const body = await service.update(user, 'cd', { target_date: '2020-06-01' });
    expect(written.autoArchiveWaivedDate).toBeNull();
    expect(written.archivedAt).toBeInstanceOf(Date);
    expect(body.target_date).toBe('2020-06-01');
    expect(body.notes).toBe('nota');
    expect(body.archived_at).not.toBeNull();
    expect(events.map((event) => event.type)).toEqual([
      DomainEvent.countdownUpdated,
      DomainEvent.countdownArchived,
    ]);
    expect(events[1]?.data?.reason).toBe('expired_without_repeat');
  });

  it('#222: creating an expired countdown archives it and keeps its fields', async () => {
    const events: { type: string; data?: { reason?: string } }[] = [];
    const tx = {
      countdown: {
        create: vi.fn((args: { data: Record<string, unknown> }) => ({
          id: 'cd',
          sortOrder: 0,
          pinned: false,
          emoji: null,
          color: null,
          notes: null,
          showInSidebar: true,
          showInSmartList: true,
          dayMode: 'standard',
          deletedAt: null,
          ...args.data,
          reminders: [],
        })),
      },
    };
    const service = serviceWith(tx, events, {
      run: (input) =>
        input.execute(tx).then((body) => ({ body, replayed: false, statusCode: 201 })),
    });
    const created = await service.create(
      user,
      { title: 'Viene Primo Carlos', target_date: '2020-01-01', notes: 'casa' },
      undefined,
    );
    expect(created.body).toMatchObject({
      title: 'Viene Primo Carlos',
      target_date: '2020-01-01',
      notes: 'casa',
    });
    expect(created.body.archived_at).not.toBeNull();
    expect(events.map((event) => event.type)).toEqual([
      DomainEvent.countdownCreated,
      DomainEvent.countdownArchived,
    ]);
  });

  it('#222: a repeating countdown and a birthday are not archived on create', async () => {
    const events: { type: string }[] = [];
    const tx = {
      countdown: {
        create: vi.fn((args: { data: Record<string, unknown> }) => ({
          id: 'cd',
          sortOrder: 0,
          pinned: false,
          emoji: null,
          color: null,
          notes: null,
          showInSidebar: true,
          showInSmartList: true,
          dayMode: 'standard',
          deletedAt: null,
          ...args.data,
          reminders: [],
        })),
      },
    };
    const service = serviceWith(tx, events, {
      run: (input) =>
        input.execute(tx).then((body) => ({ body, replayed: false, statusCode: 201 })),
    });
    const yearly = await service.create(
      user,
      { title: 'Aniversario', target_date: '2020-01-01', repeat_rule: 'yearly' },
      undefined,
    );
    const birthday = await service.create(
      user,
      { title: 'Cumple', target_date: '2020-01-01', type: 'birthday' },
      undefined,
    );
    expect(yearly.body.archived_at).toBeNull();
    expect(birthday.body.archived_at).toBeNull();
    expect(birthday.body.repeat_rule).toBe('yearly');
    expect(events.map((event) => event.type)).toEqual([
      DomainEvent.countdownCreated,
      DomainEvent.countdownCreated,
    ]);
  });

  it('#222: the scheduler archives a past countdown in the owner zone and skips a waiver', async () => {
    const madrid = {
      ...stored('2026-11-13'),
      owner: { timeZone: 'Europe/Madrid' },
    };
    const findMany = vi.fn();
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const events: {
      type: string;
      data?: { reason?: string; countdown?: { title?: string } };
      actor?: { actorKind?: string };
    }[] = [];
    findMany.mockResolvedValue([madrid]);
    const service = new CountdownsService(
      {
        countdown: { findMany },
        $transaction: (fn: (tx: object) => Promise<unknown>) =>
          fn({
            countdown: {
              updateMany,
              findFirst: vi.fn().mockResolvedValue({
                ...madrid,
                archivedAt: new Date('2026-11-13T23:30:00.000Z'),
              }),
            },
            reminderDelivery: { deleteMany },
          }),
      } as never,
      {
        record: vi.fn((_tx: unknown, actor: unknown, event: { type: string; data?: unknown }) => {
          events.push({ type: event.type, data: event.data as never, actor: actor as never });
        }),
      } as never,
      {} as never,
    );
    expect(await service.archiveExpired(new Date('2026-11-13T22:30:00.000Z'))).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
    expect(await service.archiveExpired(new Date('2026-11-13T23:30:00.000Z'))).toBe(1);
    expect(deleteMany).toHaveBeenCalledWith({ where: { countdownId: 'cd', status: 'scheduled' } });
    expect(events[0]?.data?.reason).toBe('expired_without_repeat');
    expect(events[0]?.data?.countdown?.title).toBe('Viene Primo Carlos');
    expect(events[0]?.actor?.actorKind).toBe('automation');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { deletedAt: null, archivedAt: null, type: 'countdown', repeatRule: 'none' },
      }),
    );

    findMany.mockResolvedValue([
      { ...madrid, autoArchiveWaivedDate: new Date('2026-11-13T00:00:00.000Z') },
    ]);
    updateMany.mockClear();
    expect(await service.archiveExpired(new Date('2026-12-02T12:00:00.000Z'))).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();

    findMany.mockResolvedValue([{ ...madrid, owner: { timeZone: 'Pacific/Honolulu' } }]);
    expect(await service.archiveExpired(new Date('2026-11-14T09:00:00.000Z'))).toBe(0);
    expect(await service.archiveExpired(new Date('2026-11-14T10:30:00.000Z'))).toBe(1);

    findMany.mockResolvedValue([{ ...madrid, repeatRule: 'yearly' }]);
    updateMany.mockClear();
    expect(await service.archiveExpired(new Date('2026-12-02T12:00:00.000Z'))).toBe(0);
    findMany.mockResolvedValue([{ ...madrid, type: 'birthday' }]);
    expect(await service.archiveExpired(new Date('2026-12-02T12:00:00.000Z'))).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
