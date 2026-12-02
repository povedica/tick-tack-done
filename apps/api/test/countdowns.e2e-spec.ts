import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { calendarDate } from '@reflexionia/domain';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { loadRootEnv } from '../src/load-env.js';
import { CountdownsService } from '../src/modules/countdowns/countdowns.service.js';

loadRootEnv();
process.env.AUTH_MODE = 'dev';
const prisma = new PrismaClient();
describe('RF-2431/2440 countdown API parity', () => {
  let app: INestApplication;
  const email = `countdown-${randomUUID()}@example.test`;
  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.create({
      data: { email, displayName: 'Countdown test', timeZone: 'Europe/Madrid' },
    });
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  it('RF-2401/2404/2405: paginates ordered records and round-trips edits, archive and restore', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const headers = { 'X-Dev-User-Email': email };
    const ids: string[] = [];
    for (const [title, target_date] of [
      ['Later', '2099-12-31'],
      ['Near', '2099-01-01'],
      ['Pinned', '2099-06-01'],
    ]) {
      const created = await request(server)
        .post('/api/v1/countdowns')
        .set(headers)
        .set('Idempotency-Key', randomUUID())
        .send({ title, target_date })
        .expect(201);
      ids.push(created.body.id as string);
    }
    await request(server)
      .patch(`/api/v1/countdowns/${ids[2]}`)
      .set(headers)
      .send({
        pinned: true,
        emoji: '✈️',
        color: 'blue',
        repeat_rule: 'yearly',
        day_mode: 'plus_one',
        reminders: [{ offset_days: 0, constant: true }],
        notes: 'Test notes',
        show_in_sidebar: false,
        show_in_smart_list: false,
      })
      .expect(200);
    const first = await request(server).get('/api/v1/countdowns?limit=2').set(headers).expect(200);
    expect(first.body.items.map((item: { title: string }) => item.title)).toEqual([
      'Pinned',
      'Near',
    ]);
    expect(first.body.items[0]).toMatchObject({
      emoji: '✈️',
      color: 'blue',
      notes: 'Test notes',
      reminders: [{ offset_days: 0, constant: true }],
      show_in_sidebar: false,
    });
    const second = await request(server)
      .get('/api/v1/countdowns')
      .query({ limit: 2, cursor: first.body.next_cursor })
      .set(headers)
      .expect(200);
    expect(second.body.items.map((item: { title: string }) => item.title)).toEqual(['Later']);
    expect(second.body.next_cursor).toBeNull();
    await request(server).get('/api/v1/countdowns?limit=0').set(headers).expect(400);
    await request(server).get('/api/v1/countdowns?cursor=bad').set(headers).expect(400);
    await request(server).post(`/api/v1/countdowns/${ids[2]}/archive`).set(headers).expect(200);
    expect(
      (await request(server).get('/api/v1/countdowns?archived=true').set(headers)).body.items,
    ).toHaveLength(1);
    await request(server).post(`/api/v1/countdowns/${ids[2]}/unarchive`).set(headers).expect(200);
    await request(server).delete(`/api/v1/countdowns/${ids[2]}`).set(headers).expect(204);
    const restored = await request(server)
      .post(`/api/v1/countdowns/${ids[2]}/restore`)
      .set(headers)
      .expect(200);
    expect(restored.body).toMatchObject({ id: ids[2], emoji: '✈️', pinned: true });
  });

  it('#222: archives a non-repeating countdown after its date and does not loop on unarchive', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const headers = { 'X-Dev-User-Email': email };
    const today = calendarDate(new Date().toISOString(), 'Europe/Madrid');
    if (today === null) throw new Error('timezone');
    const post = (body: Record<string, unknown>) =>
      request(server)
        .post('/api/v1/countdowns')
        .set(headers)
        .set('Idempotency-Key', randomUUID())
        .send(body);
    const titles = async (archived: boolean): Promise<string[]> => {
      const listed = await request(server)
        .get('/api/v1/countdowns')
        .query({ archived })
        .set(headers)
        .expect(200);
      return (listed.body.items as { title: string }[]).map((item) => item.title);
    };
    const onTheDay = await post({ title: 'Hoy mismo', target_date: today }).expect(201);
    expect(onTheDay.body.archived_at).toBeNull();
    expect(await titles(false)).toContain('Hoy mismo');

    const expired = await post({
      title: 'Viene Primo Carlos',
      target_date: '2026-11-13',
      notes: 'casa',
    }).expect(201);
    expect(expired.body.archived_at).not.toBeNull();
    expect(expired.body).toMatchObject({
      title: 'Viene Primo Carlos',
      target_date: '2026-11-13',
      notes: 'casa',
    });
    expect(await titles(false)).not.toContain('Viene Primo Carlos');
    expect(await titles(true)).toContain('Viene Primo Carlos');

    const restored = await request(server)
      .post(`/api/v1/countdowns/${expired.body.id}/unarchive`)
      .set(headers)
      .expect(200);
    expect(restored.body).toMatchObject({
      title: 'Viene Primo Carlos',
      target_date: '2026-11-13',
      notes: 'casa',
      archived_at: null,
    });
    const countdowns = app.get(CountdownsService);
    await countdowns.archiveExpired(new Date());
    expect(await titles(false)).toContain('Viene Primo Carlos');
    expect(await titles(true)).not.toContain('Viene Primo Carlos');

    const renamed = await request(server)
      .patch(`/api/v1/countdowns/${expired.body.id}`)
      .set(headers)
      .send({ title: 'Primo Carlos sigue' })
      .expect(200);
    expect(renamed.body.archived_at).toBeNull();
    expect(renamed.body.notes).toBe('casa');

    const moved = await request(server)
      .patch(`/api/v1/countdowns/${expired.body.id}`)
      .set(headers)
      .send({ target_date: '2020-02-02' })
      .expect(200);
    expect(moved.body.archived_at).not.toBeNull();
    expect(moved.body.target_date).toBe('2020-02-02');
    expect(moved.body.notes).toBe('casa');

    const yearly = await post({
      title: 'Cada año',
      target_date: '2020-01-01',
      repeat_rule: 'yearly',
    }).expect(201);
    const birthday = await post({
      title: 'Cumpleaños antiguo',
      target_date: '2020-01-01',
      type: 'birthday',
      repeat_rule: 'none',
    }).expect(201);
    expect(yearly.body.archived_at).toBeNull();
    expect(birthday.body.archived_at).toBeNull();
    await countdowns.archiveExpired(new Date());
    expect(await titles(false)).toEqual(expect.arrayContaining(['Cada año', 'Cumpleaños antiguo']));

    const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
    const legacy = await prisma.countdown.create({
      data: {
        ownerId: owner.id,
        title: 'Ya vencida en la base',
        targetDate: new Date('2026-11-13T00:00:00.000Z'),
        notes: 'sin pérdida',
      },
    });
    await countdowns.archiveExpired(new Date());
    const stored = await prisma.countdown.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(stored.archivedAt).not.toBeNull();
    expect(stored.deletedAt).toBeNull();
    expect(stored.title).toBe('Ya vencida en la base');
    expect(stored.notes).toBe('sin pérdida');
    expect(stored.targetDate.toISOString().slice(0, 10)).toBe('2026-11-13');
    expect(await titles(true)).toContain('Ya vencida en la base');
    await request(server)
      .post(`/api/v1/countdowns/${legacy.id}/unarchive`)
      .set(headers)
      .expect(200);
    await countdowns.archiveExpired(new Date());
    expect(await titles(false)).toContain('Ya vencida en la base');
  });
});
