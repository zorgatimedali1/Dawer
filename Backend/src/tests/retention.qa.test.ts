import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';
import { handleRetentionRoute } from '../features/retention';
import { computeBlocker } from '../features/retention/domain/cycles';
import { createTestEnv, type TestDatabase } from './helpers/d1';
import { jsonRequest, seedMerchant, type SeededMerchant } from './helpers/fixtures';

let db: TestDatabase;
let env: Env;
let alice: SeededMerchant;
let bob: SeededMerchant;
let requestCounter = 0;

const FIXED_NOW = '2026-03-10T10:00:00.000Z';

async function readBody(response: Response): Promise<any> {
  return (await response.json()) as any;
}

async function api(
  path: string,
  method = 'GET',
  payload?: unknown,
  token: string = alice.token,
): Promise<Response> {
  return handleRetentionRoute(
    jsonRequest(`/api/retention${path}`, method, payload, token),
    env,
  );
}

function expectNoStore(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('no-store');
}

async function createService(
  overrides: Record<string, unknown> = {},
  token: string = alice.token,
): Promise<any> {
  requestCounter += 1;
  const response = await api(
    '/services',
    'POST',
    {
      name: `QA Service ${requestCounter}`,
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 50000,
      ...overrides,
    },
    token,
  );
  expect(response.status).toBe(201);
  return (await readBody(response)).service;
}

async function recordVisit(
  serviceId: string,
  overrides: Record<string, unknown> = {},
  token: string = alice.token,
): Promise<{ response: Response; payload: any; requestId: string }> {
  const requestId = (overrides.requestId as string | undefined) ?? crypto.randomUUID();
  const response = await api(
    '/visits',
    'POST',
    {
      requestId,
      phone: '22123456',
      fullName: 'Amira',
      serviceId,
      ...overrides,
    },
    token,
  );
  const payload = response.ok ? await readBody(response) : null;
  return { response, payload, requestId };
}

async function openManual(
  cycleId: string,
  token: string = alice.token,
  payload: unknown = {},
): Promise<{ response: Response; body: any }> {
  const response = await api(`/cycles/${cycleId}/manual-link`, 'POST', payload, token);
  const body = response.ok ? await readBody(response) : null;
  return { response, body };
}

async function confirmManual(
  cycleId: string,
  logId: string,
  token: string = alice.token,
): Promise<{ response: Response; body: any }> {
  const response = await api(
    `/cycles/${cycleId}/manual-confirm`,
    'POST',
    { logId },
    token,
  );
  const body = response.ok ? await readBody(response) : null;
  return { response, body };
}

async function manualSend(
  cycleId: string,
  token: string = alice.token,
): Promise<{ logId: string; cycle: any }> {
  const opened = await openManual(cycleId, token);
  expect(opened.response.status).toBe(200);
  const confirmed = await confirmManual(cycleId, opened.body.logId, token);
  expect(confirmed.response.status).toBe(200);
  return { logId: opened.body.logId, cycle: confirmed.body.cycle };
}

function clearCooldowns(businessId: string = alice.businessId): void {
  db.prepare(`UPDATE retention_customers SET next_contact_after = NULL WHERE business_id = ?`)
    .bind(businessId)
    .run();
}

async function addStaff(): Promise<SeededMerchant> {
  const staff = await seedMerchant(db, {
    email: `staff-${crypto.randomUUID()}@example.test`,
    withBusiness: false,
  });
  db.prepare(
    `INSERT INTO business_members (id, business_id, user_id, role, created_at)
     VALUES (?, ?, ?, 'STAFF', ?)`,
  )
    .bind(crypto.randomUUID(), alice.businessId, staff.userId, new Date().toISOString())
    .run();
  return staff;
}

beforeEach(async () => {
  requestCounter = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXED_NOW));
  const testEnv = createTestEnv();
  db = testEnv.DB;
  env = testEnv as unknown as Env;
  alice = await seedMerchant(db, {
    email: 'alice@example.test',
    businessName: 'Alice Beauty',
    withActiveSubscription: true,
  });
  bob = await seedMerchant(db, {
    email: 'bob@example.test',
    businessName: 'Bob Barber',
    withActiveSubscription: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
});

describe('retention QA: authorization and tenant isolation', () => {
  it('enforces owner-only gates, staff workflows and cross-tenant IDOR protection on every resource', async () => {
    const service = await createService({ name: 'Gel Nails' });
    const dueVisit = await recordVisit(service.id, {
      requestId: 'alice-shared-req',
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(dueVisit.response.status).toBe(201);
    const customerId = dueVisit.payload.customer.id;
    const cycleId = dueVisit.payload.cycle.id;
    const visitId = dueVisit.payload.visit.id;
    const staff = await addStaff();

    // Owner-only configuration and destructive operations.
    const ownerOnlyChecks: Array<[string, string, unknown]> = [
      ['/settings', 'PUT', { cooldownDays: 5 }],
      ['/services', 'POST', { name: 'Nope', cycleDays: 10 }],
      [`/services/${service.id}`, 'PATCH', { name: 'Nope' }],
      [`/services/${service.id}`, 'DELETE', undefined],
      ['/templates/winback/manual_whatsapp/fr', 'PUT', { body: 'Nope' }],
      [`/visits/${visitId}`, 'PATCH', { refundedMillimes: 1000 }],
      [`/visits/${visitId}`, 'DELETE', { reason: 'nope' }],
    ];
    for (const [path, method, payload] of ownerOnlyChecks) {
      const response = await api(path, method, payload, staff.token);
      expect(response.status, `${method} ${path}`).toBe(403);
      expectNoStore(response);
    }
    expect((await createServiceList(service.id)).name).toBe('Gel Nails');

    // Members can run the full manual workflow and log visits.
    const staffOpen = await openManual(cycleId, staff.token);
    expect(staffOpen.response.status).toBe(200);
    const staffConfirm = await confirmManual(cycleId, staffOpen.body.logId, staff.token);
    expect(staffConfirm.response.status).toBe(200);
    expect((await api(`/cycles/${cycleId}/logs`, 'GET', undefined, staff.token)).status).toBe(200);

    const staffVisit = await recordVisit(
      service.id,
      { phone: '25123456', fullName: 'Staff Client', visitedAt: '2026-02-17T10:00:00.000Z' },
      staff.token,
    );
    expect(staffVisit.response.status).toBe(201);
    expect(
      (await api(`/cycles/${staffVisit.payload.cycle.id}/skip`, 'POST', {}, staff.token)).status,
    ).toBe(200);
    const staffPatchCustomer = await api(
      `/customers/${staffVisit.payload.customer.id}`,
      'PATCH',
      { fullName: 'Renamed by Staff' },
      staff.token,
    );
    expect(staffPatchCustomer.status).toBe(200);
    expect((await api('/templates/preview', 'POST', { body: 'Hi {{client_name}}' }, staff.token)).status).toBe(200);
    const staffOptOut = await api(
      `/customers/${staffVisit.payload.customer.id}/opt-out`,
      'POST',
      { scope: 'email' },
      staff.token,
    );
    expect(staffOptOut.status).toBe(200);

    // Bob's tenant starts provisioned and empty.
    expect((await api('/bootstrap', 'GET', undefined, bob.token)).status).toBe(200);
    const bobOpen = await openManual(cycleId, bob.token);
    expect(bobOpen.response.status).toBe(404);
    const bobConfirm = await confirmManual(cycleId, staffOpen.body.logId, bob.token);
    expect(bobConfirm.response.status).toBe(404);
    expect((await api(`/cycles/${cycleId}/skip`, 'POST', {}, bob.token)).status).toBe(404);
    expect((await api(`/cycles/${cycleId}/logs`, 'GET', undefined, bob.token)).status).toBe(404);
    expect((await api(`/services/${service.id}`, 'PATCH', { name: 'Hacked' }, bob.token)).status).toBe(404);
    expect((await api(`/services/${service.id}`, 'DELETE', undefined, bob.token)).status).toBe(404);
    expect((await api(`/visits/${visitId}`, 'PATCH', { refundedMillimes: 1000 }, bob.token)).status).toBe(404);
    expect((await api(`/visits/${visitId}`, 'DELETE', { reason: 'hack' }, bob.token)).status).toBe(404);
    expect((await api(`/customers/${customerId}`, 'GET', undefined, bob.token)).status).toBe(404);
    expect((await api(`/customers/${customerId}`, 'PATCH', { fullName: 'Hacked' }, bob.token)).status).toBe(404);
    expect((await api(`/customers/${customerId}/opt-out`, 'POST', { scope: 'all' }, bob.token)).status).toBe(404);
    expect((await api('/customers/lookup?phone=22123456', 'GET', undefined, bob.token)).status).toBe(200);
    expect((await readBody(await api('/customers/lookup?phone=22123456', 'GET', undefined, bob.token))).match).toBeNull();
    expect((await readBody(await api('/visits', 'GET', undefined, bob.token))).visits).toEqual([]);
    expect((await readBody(await api('/queue?view=all', 'GET', undefined, bob.token))).rows).toEqual([]);
    expect((await readBody(await api('/kpis', 'GET', undefined, bob.token))).kpis.contacted).toBe(0);

    // Bob can update his own template without touching Alice's.
    const aliceTemplatesBefore = (await readBody(await api('/templates'))).templates;
    const bobTemplatePut = await api(
      '/templates/winback/manual_whatsapp/fr',
      'PUT',
      { body: 'Bonjour Bob {{client_name}}' },
      bob.token,
    );
    expect(bobTemplatePut.status).toBe(200);
    expect((await readBody(await api('/templates'))).templates).toEqual(aliceTemplatesBefore);

    // The same idempotency requestId is scoped per tenant.
    const bobService = await createService({ name: 'Bob Cut' }, bob.token);
    const bobVisit = await recordVisit(
      bobService.id,
      { requestId: 'alice-shared-req', phone: '22123456' },
      bob.token,
    );
    expect(bobVisit.response.status).toBe(201);
    expect(bobVisit.payload.replay).toBe(false);
    expect(bobVisit.payload.visit.id).not.toBe(visitId);

    // Alice's records are unchanged after all attempted cross-tenant calls.
    expect((await createServiceList(service.id)).name).toBe('Gel Nails');
    const aliceVisit = db.query<any>(`SELECT * FROM retention_visits WHERE id = ?`, visitId)[0];
    expect(aliceVisit).toMatchObject({ status: 'active', refunded_millimes: 0 });
    const aliceCustomer = db.query<any>(`SELECT * FROM retention_customers WHERE id = ?`, customerId)[0];
    expect(aliceCustomer.full_name).toBe('Amira');
    expect(aliceCustomer.do_not_contact_at).toBeNull();
    const bobAudit = db.query<any>(
      `SELECT * FROM audit_logs WHERE business_id = ? AND entity_id = ?`,
      bob.businessId,
      cycleId,
    );
    expect(bobAudit).toHaveLength(0);
  });

  async function createServiceList(serviceId: string): Promise<any> {
    const rows = (await readBody(await api('/services'))).services;
    return rows.find((row: any) => row.id === serviceId);
  }
});

describe('retention QA: visit idempotency and concurrency', () => {
  it('replays duplicate and concurrent requestIds and keeps one open cycle per customer and service', async () => {
    const service = await createService({ name: 'Gel Nails' });
    const payload = {
      requestId: 'stable-request-1',
      phone: '22123456',
      fullName: 'Amira',
      serviceId: service.id,
      visitedAt: '2026-02-17T10:00:00.000Z',
    };

    const [first, second] = await Promise.all([
      api('/visits', 'POST', payload),
      api('/visits', 'POST', payload),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 201]);
    const bodies = [await readBody(first), await readBody(second)];
    const created = bodies.find((body) => body.replay === false);
    const replayed = bodies.find((body) => body.replay === true);
    expect(created.visit.id).toBe(replayed.visit.id);
    expect(created.cycle.id).toBe(replayed.cycle.id);
    expect(replayed.visit.requestId).toBe('stable-request-1');

    // A replay with different fields returns the original visit untouched.
    const mutatedReplay = await api('/visits', 'POST', {
      ...payload,
      phone: '29999999',
      visitedAt: '2026-03-01T10:00:00.000Z',
    });
    expect(mutatedReplay.status).toBe(200);
    const mutatedBody = await readBody(mutatedReplay);
    expect(mutatedBody.replay).toBe(true);
    expect(mutatedBody.visit.id).toBe(created.visit.id);
    expect(mutatedBody.customer.phone).toBe('+21622123456');
    expect(mutatedBody.visit.visitedAt).toBe('2026-02-17T10:00:00.000Z');
    expect(
      db.query<{ count: number }>(`SELECT COUNT(*) AS count FROM retention_visits WHERE business_id = ?`, alice.businessId)[0].count,
    ).toBe(1);

    // A new distinct visit closes the previous pending cycle for the same service.
    const newer = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-02-18T10:00:00.000Z',
    });
    expect(newer.response.status).toBe(201);
    expect(newer.payload.cycle.id).not.toBe(created.cycle.id);
    expect(newer.payload.closedCycles).toEqual([
      {
        id: created.cycle.id,
        status: 'skipped',
        statusReason: 'returned_before_reminder',
        conversionType: null,
        recoveredAmountMillimes: 0,
      },
    ]);
    const openCycles = db.query<{ count: number }>(
      `SELECT COUNT(*) AS count FROM retention_cycles
       WHERE business_id = ? AND customer_id = ? AND service_id = ? AND status IN ('pending', 'sent')`,
      alice.businessId,
      created.customer.id,
      service.id,
    )[0];
    expect(openCycles.count).toBe(1);
  });
});

describe('retention QA: settings kill switch', () => {
  it('blocks operational writes while disabled, keeps reads/replays available, and resumes after re-enable', async () => {
    const service = await createService({ name: 'Gel Nails' });
    const visit = await recordVisit(service.id, {
      requestId: 'before-disable',
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(visit.response.status).toBe(201);
    const cycleId = visit.payload.cycle.id;
    const opened = await openManual(cycleId);
    expect(opened.response.status).toBe(200);

    const disable = await api('/settings', 'PUT', { enabled: false });
    expect(disable.status).toBe(200);
    expect((await readBody(disable)).settings.enabled).toBe(false);

    // Read endpoints remain available.
    for (const path of ['/bootstrap', '/settings', '/services', '/templates', '/visits', '/customers', '/queue?view=all', '/kpis', `/cycles/${cycleId}/logs`]) {
      const response = await api(path);
      expect(response.status, path).toBe(200);
      expectNoStore(response);
    }
    const bootstrap = await readBody(await api('/bootstrap'));
    expect(bootstrap.settings.enabled).toBe(false);

    const row = (await readBody(await api('/queue?view=all'))).rows.find((item: any) => item.id === cycleId);
    expect(row).toMatchObject({
      status: 'pending',
      blocker: 'disabled',
      canOpenManual: false,
      canConfirmManual: false,
      manualMessage: null,
      waUrl: null,
    });

    // Operational writes are rejected.
    const newVisit = await recordVisit(service.id, { phone: '23123456' });
    expect(newVisit.response.status).toBe(409);
    expect((await openManual(cycleId)).response.status).toBe(409);
    expect((await confirmManual(cycleId, opened.body.logId)).response.status).toBe(409);
    const logStillOpened = db.query<{ status: string }>(
      `SELECT status FROM retention_logs WHERE id = ?`,
      opened.body.logId,
    )[0];
    expect(logStillOpened.status).toBe('manual_opened');

    // Replay still returns the original visit while disabled.
    const replay = await api('/visits', 'POST', {
      requestId: 'before-disable',
      phone: '29999999',
      fullName: 'Ignored',
      serviceId: service.id,
    });
    expect(replay.status).toBe(200);
    const replayBody = await readBody(replay);
    expect(replayBody.replay).toBe(true);
    expect(replayBody.visit.id).toBe(visit.payload.visit.id);

    // Re-enabling restores the workflow and preserves the opened log.
    expect((await api('/settings', 'PUT', { enabled: true })).status).toBe(200);
    const rowEnabled = (await readBody(await api('/queue?view=all'))).rows.find((item: any) => item.id === cycleId);
    expect(rowEnabled).toMatchObject({
      blocker: 'manual_awaiting_confirmation',
      canConfirmManual: true,
    });
    const confirmed = await confirmManual(cycleId, opened.body.logId);
    expect(confirmed.response.status).toBe(200);
    expect(confirmed.body.cycle.status).toBe('sent');
  });

  it('orders the disabled blocker first in the domain policy', () => {
    const blocker = computeBlocker({
      status: 'pending',
      doNotContact: true,
      dueState: 'expired',
      manualOpened: true,
      manualConfirmed: false,
      nextContactAfter: '2026-03-20T00:00:00Z',
      nowMs: Date.parse('2026-03-10T10:00:00Z'),
      today: '2026-03-10',
      remindFromDate: '2026-03-05',
      enabled: false,
    });
    expect(blocker).toBe('disabled');
  });
});

describe('retention QA: contact policy consistency', () => {
  it('enforces cooldown, not-due-yet and expiry consistently in queue and endpoints', async () => {
    const dueService = await createService({ name: 'Due Service', cycleDays: 21, reminderLeadDays: 5 });
    const longService = await createService({ name: 'Long Service', cycleDays: 30, reminderLeadDays: 5 });
    const shortService = await createService({ name: 'Short Service', cycleDays: 5, reminderLeadDays: 0 });

    const dueVisit = await recordVisit(dueService.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const dueCycleId = dueVisit.payload.cycle.id;
    const dueCustomerId = dueVisit.payload.customer.id;
    const dueRow = (await readBody(await api('/queue?view=open'))).rows.find((row: any) => row.id === dueCycleId);
    expect(dueRow).toMatchObject({
      blocker: null,
      canOpenManual: true,
      dueState: 'due',
    });
    const opened = await openManual(dueCycleId);
    expect(opened.response.status).toBe(200);
    expect(dueRow.waUrl).toBe(opened.body.url);

    // A concurrent event (or another reminder) puts the customer in cooldown
    // between opening and confirming; the server must reject confirmation.
    db.prepare(`UPDATE retention_customers SET next_contact_after = ? WHERE id = ?`)
      .bind('2026-03-12T00:00:00.000Z', dueCustomerId)
      .run();
    const blockedConfirm = await confirmManual(dueCycleId, opened.body.logId);
    expect(blockedConfirm.response.status).toBe(409);
    const stillPending = db.query<{ status: string }>(
      `SELECT status FROM retention_cycles WHERE id = ?`,
      dueCycleId,
    )[0];
    expect(stillPending.status).toBe('pending');
    clearCooldowns();
    expect((await confirmManual(dueCycleId, opened.body.logId)).response.status).toBe(200);

    // Not due yet (quiet days off so the not-due blocker is surfaced).
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });
    const upcoming = await recordVisit(longService.id, {
      phone: '23123456',
      visitedAt: '2026-03-10T08:00:00.000Z',
    });
    expect(upcoming.response.status).toBe(201);
    const upcomingRow = (await readBody(await api('/queue?view=open'))).rows.find(
      (row: any) => row.id === upcoming.payload.cycle.id,
    );
    expect(upcomingRow).toMatchObject({
      dueState: 'upcoming',
      blocker: 'not_due_yet',
      canOpenManual: false,
      manualMessage: null,
      waUrl: null,
    });
    expect((await openManual(upcoming.payload.cycle.id)).response.status).toBe(409);

    // Expired with zero grace.
    await api('/settings', 'PUT', { overdueGraceDays: 0, postVisitQuietDays: 0 });
    const expiredVisit = await recordVisit(shortService.id, {
      phone: '24123456',
      visitedAt: '2026-03-01T10:00:00.000Z',
    });
    expect(expiredVisit.response.status).toBe(201);
    const expiredRow = (await readBody(await api('/queue?view=open'))).rows.find(
      (row: any) => row.id === expiredVisit.payload.cycle.id,
    );
    expect(expiredRow).toMatchObject({
      dueState: 'expired',
      blocker: 'expired',
      canOpenManual: false,
      manualMessage: null,
      waUrl: null,
    });
    expect((await openManual(expiredVisit.payload.cycle.id)).response.status).toBe(409);

    // Archiving a service cancels pending cycles and prevents later opens.
    const archiveService = await createService({ name: 'Archive Me' });
    const archiveVisit = await recordVisit(archiveService.id, {
      phone: '25123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(archiveVisit.response.status).toBe(201);
    const archived = await api(`/services/${archiveService.id}`, 'DELETE');
    expect(archived.status).toBe(200);
    const archivedCycle = db.query<{ status: string; status_reason: string }>(
      `SELECT status, status_reason FROM retention_cycles WHERE id = ?`,
      archiveVisit.payload.cycle.id,
    )[0];
    expect(archivedCycle).toEqual({ status: 'skipped', status_reason: 'service_archived' });
    expect((await openManual(archiveVisit.payload.cycle.id)).response.status).toBe(409);
  });
});

describe('retention QA: opt-out scopes', () => {
  it('applies channel-specific opt-out without blocking WhatsApp for SMS or email-only revocations', async () => {
    const service = await createService({ name: 'Gel Nails' });
    const visit = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(visit.response.status).toBe(201);
    const customerId = visit.payload.customer.id;
    const cycleId = visit.payload.cycle.id;

    const emailOptOut = await api(`/customers/${customerId}/opt-out`, 'POST', {
      scope: 'email',
      source: 'merchant_recorded',
      note: 'no email please',
    });
    expect(emailOptOut.status).toBe(200);
    const emailBody = await readBody(emailOptOut);
    expect(emailBody.customer.doNotContact).toBe(false);
    expect(emailBody.cancelledCycles).toBe(0);
    expect(db.query<{ status: string }>(`SELECT status FROM retention_cycles WHERE id = ?`, cycleId)[0].status).toBe('pending');

    const afterEmailLink = await openManual(cycleId);
    expect(afterEmailLink.response.status).toBe(200);

    const smsOptOut = await api(`/customers/${customerId}/opt-out`, 'POST', {
      scope: 'sms',
      source: 'merchant_recorded',
    });
    expect(smsOptOut.status).toBe(200);
    const smsBody = await readBody(smsOptOut);
    expect(smsBody.customer.doNotContact).toBe(false);
    expect(smsBody.cancelledCycles).toBe(0);
    expect(db.query<{ status: string }>(`SELECT status FROM retention_cycles WHERE id = ?`, cycleId)[0].status).toBe('pending');
    expect(
      db.query<{ channel: string; status: string }>(
        `SELECT channel, status FROM retention_customer_consents
         WHERE business_id = ? AND customer_id = ? ORDER BY channel`,
        alice.businessId,
        customerId,
      ),
    ).toEqual([
      { channel: 'email', status: 'revoked' },
      { channel: 'sms', status: 'revoked' },
    ]);

    const whatsappOptOut = await api(`/customers/${customerId}/opt-out`, 'POST', {
      scope: 'whatsapp',
      source: 'merchant_recorded',
      note: 'no whatsapp',
    });
    expect(whatsappOptOut.status).toBe(200);
    const whatsappBody = await readBody(whatsappOptOut);
    expect(whatsappBody.customer).toMatchObject({
      id: customerId,
      doNotContact: true,
      doNotContactAt: FIXED_NOW,
    });
    expect(
      db.query<{ do_not_contact_reason: string }>(
        `SELECT do_not_contact_reason FROM retention_customers WHERE id = ?`,
        customerId,
      )[0].do_not_contact_reason,
    ).toBe('no whatsapp');
    expect(whatsappBody.cancelledCycles).toBe(1);
    const cancelled = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleId)[0];
    expect(cancelled).toMatchObject({ status: 'cancelled', status_reason: 'opted_out' });
    const consents = db.query<{ channel: string; status: string }>(
      `SELECT channel, status FROM retention_customer_consents
       WHERE business_id = ? AND customer_id = ? ORDER BY channel`,
      alice.businessId,
      customerId,
    );
    expect(consents).toEqual([
      { channel: 'email', status: 'revoked' },
      { channel: 'sms', status: 'revoked' },
      { channel: 'whatsapp', status: 'revoked' },
    ]);
    expect((await openManual(cycleId)).response.status).toBe(409);
    expect((await confirmManual(cycleId, afterEmailLink.body.logId)).response.status).toBe(409);
    expect((await api(`/customers/${customerId}/opt-out`, 'POST', { scope: 'fax' })).status).toBe(400);

    const auditRows = db.query<{ metadata: string }>(
      `SELECT metadata FROM audit_logs WHERE business_id = ? AND action = 'retention.customer.opted_out' ORDER BY created_at`,
      alice.businessId,
    );
    expect(auditRows).toHaveLength(3);
    expect(auditRows.map((row) => row.metadata).join(' ')).not.toContain('22123456');
    expect(auditRows.map((row) => row.metadata).join(' ')).not.toContain('no email');
  });
});

describe('retention QA: refunds, voids and cooldown repair', () => {
  it('reverses converted visit accounting, validates refunds and repairs next_contact_after after voiding', async () => {
    const service = await createService({
      name: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 100000,
    });
    const firstVisit = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(firstVisit.response.status).toBe(201);
    await manualSend(firstVisit.payload.cycle.id);

    const returnVisit = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:00:00.000Z',
      amountMillimes: 100000,
    });
    expect(returnVisit.response.status).toBe(201);
    const returnVisitId = returnVisit.payload.visit.id;
    const cycleId = firstVisit.payload.cycle.id;
    expect(returnVisit.payload.attribution).toEqual({
      cycleId,
      conversionType: 'same_service',
      recoveredAmountMillimes: 100000,
    });

    expect((await api(`/visits/${returnVisitId}`, 'PATCH', { refundedMillimes: 25000 })).status).toBe(200);
    expect(db.query<{ recovered_amount_millimes: number }>(`SELECT recovered_amount_millimes FROM retention_cycles WHERE id = ?`, cycleId)[0].recovered_amount_millimes).toBe(75000);
    expect((await readBody(await api('/kpis'))).kpis.recoveredRevenueMillimes).toBe(75000);

    const repriced = await api(`/visits/${returnVisitId}`, 'PATCH', {
      amountMillimes: 90000,
      refundedMillimes: 30000,
    });
    expect(repriced.status).toBe(200);
    expect((await readBody(repriced)).recoveredAdjustment).toEqual({
      cycleId,
      previousRecoveredAmountMillimes: 75000,
      recoveredAmountMillimes: 60000,
    });
    expect((await api(`/visits/${returnVisitId}`, 'PATCH', { refundedMillimes: 90001 })).status).toBe(400);
    expect((await api(`/visits/${returnVisitId}`, 'PATCH', { amountMillimes: 1.5 })).status).toBe(400);
    expect((await api(`/visits/${returnVisitId}`, 'PATCH', {})).status).toBe(400);
    expect((await api('/kpis', 'GET', undefined, bob.token)).status).toBe(200);
    expect((await readBody(await api('/kpis'))).kpis.recoveredRevenueMillimes).toBe(60000);

    const voided = await api(`/visits/${returnVisitId}`, 'DELETE', { reason: 'entered twice' });
    expect(voided.status).toBe(200);
    expect((await readBody(voided)).visit).toMatchObject({ status: 'voided' });
    expect(
      db.query<{ void_reason: string; voided_by_user_id: string }>(
        `SELECT void_reason, voided_by_user_id FROM retention_visits WHERE id = ?`,
        returnVisitId,
      )[0],
    ).toEqual({ void_reason: 'entered twice', voided_by_user_id: alice.userId });
    const reversedCycle = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleId)[0];
    expect(reversedCycle).toMatchObject({
      status: 'converted',
      recovered_amount_millimes: 0,
      converted_visit_id: returnVisitId,
    });
    expect(reversedCycle.conversion_reversed_at).toBe(FIXED_NOW);
    const kpisAfterVoid = (await readBody(await api('/kpis'))).kpis;
    expect(kpisAfterVoid).toMatchObject({
      recoveredRevenueMillimes: 0,
      clientsWonBack: 0,
      recoveryRate: { numerator: 0, denominator: 1, value: 0 },
    });

    // Updating a reversed conversion visit never restores revenue.
    const patchAfterVoid = await api(`/visits/${returnVisitId}`, 'PATCH', {
      amountMillimes: 50000,
      refundedMillimes: 0,
    });
    expect(patchAfterVoid.status).toBe(409);
    expect((await api(`/visits/${returnVisitId}`, 'DELETE', { reason: 'again' })).status).toBe(409);

    // Voiding a recent visit releases its quiet-days cooldown on older cycles.
    const oldService = await createService({ name: 'Old Service', cycleDays: 21, reminderLeadDays: 5 });
    const recentService = await createService({ name: 'Recent Service', cycleDays: 30, reminderLeadDays: 5 });
    const oldVisit = await recordVisit(oldService.id, {
      phone: '23123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const oldCycleId = oldVisit.payload.cycle.id;
    const oldCustomerId = oldVisit.payload.customer.id;
    const recentVisit = await recordVisit(recentService.id, {
      phone: '23123456',
      visitedAt: '2026-03-09T10:00:00.000Z',
    });
    expect(recentVisit.response.status).toBe(201);
    expect(
      db.query<{ next_contact_after: string }>(
        `SELECT next_contact_after FROM retention_customers WHERE id = ?`,
        oldCustomerId,
      )[0].next_contact_after,
    ).toBe('2026-03-16T10:00:00.000Z');
    const rowInCooldown = (await readBody(await api('/queue?view=all'))).rows.find(
      (row: any) => row.id === oldCycleId,
    );
    expect(rowInCooldown).toMatchObject({ blocker: 'cooldown', canOpenManual: false });

    const voidRecent = await api(`/visits/${recentVisit.payload.visit.id}`, 'DELETE', { reason: 'mistake' });
    expect(voidRecent.status).toBe(200);
    expect(
      db.query<{ status: string; status_reason: string }>(
        `SELECT status, status_reason FROM retention_cycles WHERE id = ?`,
        recentVisit.payload.cycle.id,
      )[0],
    ).toEqual({ status: 'cancelled', status_reason: 'visit_voided' });
    expect(
      db.query<{ next_contact_after: string }>(
        `SELECT next_contact_after FROM retention_customers WHERE id = ?`,
        oldCustomerId,
      )[0].next_contact_after,
    ).toBe('2026-02-24T10:00:00.000Z');
    const rowReleased = (await readBody(await api('/queue?view=all'))).rows.find(
      (row: any) => row.id === oldCycleId,
    );
    expect(rowReleased).toMatchObject({ blocker: null, canOpenManual: true });
    const voidAudit = db.query<{ metadata: string }>(
      `SELECT metadata FROM audit_logs WHERE business_id = ? AND action = 'retention.visit.voided' AND entity_id = ?`,
      alice.businessId,
      recentVisit.payload.visit.id,
    )[0];
    expect(JSON.parse(voidAudit.metadata)).toMatchObject({ sourceCycleCancelled: true });
  });
});

describe('retention QA: attribution precision', () => {
  it('attributes only one cycle per return visit and rejects pre-send backdated visits', async () => {
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });
    const serviceA = await createService({ name: 'A', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 40000 });
    const serviceB = await createService({ name: 'B', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 40000 });
    const serviceC = await createService({ name: 'C', cycleDays: 1, reminderLeadDays: 1, defaultPriceMillimes: 40000 });

    const visitA = await recordVisit(serviceA.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const visitB = await recordVisit(serviceB.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T11:00:00.000Z',
    });
    expect(visitA.response.status).toBe(201);
    expect(visitB.response.status).toBe(201);
    clearCooldowns();
    await manualSend(visitA.payload.cycle.id);
    clearCooldowns();
    await manualSend(visitB.payload.cycle.id);

    const returnVisit = await recordVisit(serviceC.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:00:00.000Z',
      amountMillimes: 40000,
    });
    expect(returnVisit.response.status).toBe(201);
    expect(returnVisit.payload.attribution).toMatchObject({
      conversionType: 'cross_service',
      recoveredAmountMillimes: 40000,
    });
    const converted = db.query<any>(
      `SELECT * FROM retention_cycles WHERE business_id = ? AND customer_id = ? AND converted_visit_id = ?`,
      alice.businessId,
      visitA.payload.customer.id,
      returnVisit.payload.visit.id,
    );
    expect(converted).toHaveLength(1);
    expect([visitA.payload.cycle.id, visitB.payload.cycle.id]).toContain(converted[0].id);
    const statuses = [visitA.payload.cycle.id, visitB.payload.cycle.id].map(
      (id) => db.query<{ status: string }>(`SELECT status FROM retention_cycles WHERE id = ?`, id)[0].status,
    );
    expect(statuses.sort()).toEqual(['converted', 'sent']);

    // A backdated visit whose local date predates the send cannot be attributed.
    const serviceD = await createService({ name: 'D', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 50000 });
    const oldVisit = await recordVisit(serviceD.id, {
      phone: '23123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    await manualSend(oldVisit.payload.cycle.id);
    const preSendVisit = await recordVisit(serviceD.id, {
      phone: '23123456',
      visitedAt: '2026-03-09T10:00:00.000Z',
    });
    expect(preSendVisit.response.status).toBe(201);
    expect(preSendVisit.payload.attribution).toBeNull();
    expect(preSendVisit.payload.closedCycles).toHaveLength(1);
    expect(preSendVisit.payload.closedCycles[0]).toMatchObject({
      id: oldVisit.payload.cycle.id,
      status: 'skipped',
      statusReason: 'return_after_window',
    });
    const oldCycle = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, oldVisit.payload.cycle.id)[0];
    expect(oldCycle.converted_visit_id).toBeNull();
    expect(oldCycle.recovered_amount_millimes).toBe(0);
  });
});

describe('retention QA: manual reminder state machine and templates', () => {
  it('keeps open/confirm idempotent, rejects mismatched logs and validates template updates and previews', async () => {
    const service = await createService({ name: 'Gel Nails' });
    const visitA = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const visitB = await recordVisit(service.id, {
      phone: '23123456',
      fullName: 'Sami',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const cycleA = visitA.payload.cycle.id;
    const cycleB = visitB.payload.cycle.id;

    const firstOpen = await openManual(cycleA, alice.token, { locale: 'en' });
    expect(firstOpen.response.status).toBe(200);
    const secondOpen = await openManual(cycleA);
    expect(secondOpen.response.status).toBe(200);
    expect(secondOpen.body.logId).toBe(firstOpen.body.logId);
    expect(
      db.query<{ count: number }>(
        `SELECT COUNT(*) AS count FROM retention_logs WHERE business_id = ? AND cycle_id = ?`,
        alice.businessId,
        cycleA,
      )[0].count,
    ).toBe(1);

    const openB = await openManual(cycleB);
    expect(openB.response.status).toBe(200);
    // Confirming with a log from another cycle fails without changing anything.
    const mismatched = await confirmManual(cycleB, firstOpen.body.logId);
    expect(mismatched.response.status).toBe(404);
    expect(db.query<{ status: string }>(`SELECT status FROM retention_cycles WHERE id = ?`, cycleA)[0].status).toBe('pending');

    const confirmed = await confirmManual(cycleA, firstOpen.body.logId);
    expect(confirmed.response.status).toBe(200);
    const replayConfirm = await confirmManual(cycleA, firstOpen.body.logId);
    expect(replayConfirm.response.status).toBe(200);
    expect(replayConfirm.body.cycle).toMatchObject({
      id: cycleA,
      status: 'sent',
      firstSentAt: FIXED_NOW,
    });
    expect((await openManual(cycleA)).response.status).toBe(409);
    expect((await api(`/cycles/${cycleA}/skip`, 'POST', {})).status).toBe(409);
    const logs = (await readBody(await api(`/cycles/${cycleA}/logs`))).logs;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: 'manual_confirmed', confirmedAt: FIXED_NOW, sentAt: FIXED_NOW });

    // Skipping prevents subsequent opening/confirmation.
    expect((await api(`/cycles/${cycleB}/skip`, 'POST', {})).status).toBe(200);
    expect((await openManual(cycleB)).response.status).toBe(409);
    expect((await confirmManual(cycleB, openB.body.logId)).response.status).toBe(409);

    // Template update / preview validation.
    const blank = await api('/templates/winback/manual_whatsapp/en', 'PUT', { body: '   ' });
    expect(blank.status).toBe(400);
    const tooLong = await api('/templates/winback/manual_whatsapp/en', 'PUT', { body: 'a'.repeat(1001) });
    expect(tooLong.status).toBe(400);
    expect((await api('/templates/other/manual_whatsapp/en', 'PUT', { body: 'x' })).status).toBe(400);
    expect((await api('/templates/winback/sms/en', 'PUT', { body: 'x' })).status).toBe(400);
    expect((await api('/templates/winback/manual_whatsapp/de', 'PUT', { body: 'x' })).status).toBe(400);
    const updated = await api('/templates/winback/manual_whatsapp/en', 'PUT', {
      body: 'Hi {{client_name}}, {{oops}}',
    });
    expect(updated.status).toBe(200);
    expect((await readBody(updated)).template).toMatchObject({ locale: 'en', version: 2 });
    const preview = await api('/templates/preview', 'POST', {
      body: 'Hi {{client_name}}, {{oops}}',
      locale: 'en',
    });
    expect(preview.status).toBe(200);
    expect((await readBody(preview)).preview).toMatchObject({
      body: 'Hi Amira, ',
      characterCount: 10,
      warnings: ['Unknown placeholder: {{oops}}'],
    });
    const previewBody = await readBody(await api('/templates/preview', 'POST', { body: 'Bonjour {{client_name}}' }));
    expect(previewBody.preview.waUrl.startsWith('https://wa.me/21622123456?text=')).toBe(true);
  });
});

describe('retention QA: dates, Quick Log date-only and no-store', () => {
  it('anchors date-only Quick Log visits on DST days and rejects invalid/future dates', async () => {
    vi.setSystemTime(new Date('2026-03-29T22:30:00.000Z'));
    // The default seeded session expired at this later date; use a fresh tenant.
    const paris = await seedMerchant(db, {
      email: 'paris@example.test',
      businessName: 'Paris Beauty',
      withActiveSubscription: true,
    });
    const parisApi = (path: string, method = 'GET', payload?: unknown) =>
      api(path, method, payload, paris.token);
    await parisApi('/settings', 'PUT', { timezone: 'Europe/Paris' });
    const service = await createService({ name: 'Gel Nails' }, paris.token);

    const backdated = await recordVisit(
      service.id,
      { phone: '22123456', visitedAt: '2026-03-29' },
      paris.token,
    );
    expect(backdated.response.status).toBe(201);
    expect(backdated.payload.visit).toMatchObject({
      localDate: '2026-03-29',
      timezone: 'Europe/Paris',
      visitedAt: '2026-03-29T10:00:00.000Z',
    });
    expect(backdated.payload.cycle).toMatchObject({
      dueDate: '2026-04-19',
      remindFromDate: '2026-04-14',
    });

    const todayVisit = await recordVisit(
      service.id,
      { phone: '23123456', visitedAt: '2026-03-30' },
      paris.token,
    );
    expect(todayVisit.response.status).toBe(201);
    expect(todayVisit.payload.visit.visitedAt).toBe('2026-03-29T22:30:00.000Z');
    expect(todayVisit.payload.visit.localDate).toBe('2026-03-30');

    const futureDate = await recordVisit(
      service.id,
      { phone: '24123456', visitedAt: '2026-03-31' },
      paris.token,
    );
    expect(futureDate.response.status).toBe(400);
    const futureInstant = await recordVisit(
      service.id,
      { phone: '24123456', visitedAt: '2026-03-30T01:00:00.000Z' },
      paris.token,
    );
    expect(futureInstant.response.status).toBe(400);
    const badDate = await recordVisit(
      service.id,
      { phone: '24123456', visitedAt: '2026-02-30' },
      paris.token,
    );
    expect(badDate.response.status).toBe(400);
    const badFormat = await recordVisit(
      service.id,
      { phone: '24123456', visitedAt: '2026-03-29 10:00' },
      paris.token,
    );
    expect(badFormat.response.status).toBe(400);

    const kpi = await parisApi('/kpis?from=2026-03-29&to=2026-03-29');
    expect(kpi.status).toBe(200);
    expect((await readBody(kpi)).period).toEqual({
      from: '2026-03-29',
      to: '2026-03-29',
      timezone: 'Europe/Paris',
    });
  });

  it('returns no-store JSON on success and error responses and rejects malformed URLs', async () => {
    const successPaths = ['/bootstrap', '/settings', '/services', '/templates', '/visits', '/customers', '/queue', '/kpis'];
    for (const path of successPaths) {
      const response = await api(path);
      expect(response.status, path).toBe(200);
      expectNoStore(response);
    }
    const errorCases: Array<[string, string, unknown, number]> = [
      ['/services', 'POST', { name: '', cycleDays: 1 }, 400],
      ['/visits', 'POST', { requestId: 'x' }, 400],
      ['/cycles/missing/manual-link', 'POST', {}, 404],
      ['/bootstrap', 'POST', {}, 405],
      ['/services/%E0%A4%A', 'PATCH', {}, 400],
    ];
    for (const [path, method, payload, status] of errorCases) {
      const response = await api(path, method, payload);
      expect(response.status, `${method} ${path}`).toBe(status);
      expectNoStore(response);
      const body = await readBody(response);
      expect(body.success).toBe(false);
      expect(typeof body.message).toBe('string');
    }
  });
});
