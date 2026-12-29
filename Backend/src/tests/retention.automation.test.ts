import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';
import { handleRetentionRoute } from '../features/retention';
import { runRetentionAutomation } from '../features/retention/automation/dispatcher';
import { runReconcile } from '../lib/reconcile';
import {
  createTestEnv,
  type TestDatabase,
  type TestEnv,
} from './helpers/d1';
import { jsonRequest, seedMerchant, type SeededMerchant } from './helpers/fixtures';

const FIXED_NOW = '2026-03-10T10:00:00.000Z';
const VISIT_AT = '2026-02-17T10:00:00.000Z';

let testEnv: TestEnv;
let db: TestDatabase;
let env: Env;
let alice: SeededMerchant;
let bob: SeededMerchant;
let requestCounter = 0;
let fetchMock: ReturnType<typeof vi.fn>;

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

function okMeta(messageId = 'wamid.auto.1'): Response {
  return new Response(JSON.stringify({ messages: [{ id: messageId }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function errorMeta(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function stubFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): void {
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init ?? {}),
  );
  vi.stubGlobal('fetch', fetchMock);
}

function metaCall(index = 0): { url: string; body: any } {
  const call = fetchMock.mock.calls[index];
  const init = (call?.[1] ?? {}) as RequestInit;
  return {
    url: String(call?.[0]),
    body: JSON.parse(String(init.body ?? '{}')),
  };
}

async function runAt(nowIso: string) {
  // sendTemplateMessage retries with real timers; switch back to the test
  // clock afterwards so API setup stays deterministic.
  vi.useRealTimers();
  try {
    return await runRetentionAutomation(env, new Date(nowIso));
  } finally {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
  }
}

async function createService(
  name = 'Gel Nails',
  cycleDays = 21,
  reminderLeadDays = 5,
  token: string = alice.token,
): Promise<any> {
  requestCounter += 1;
  const response = await api(
    '/services',
    'POST',
    {
      name: `${name} ${requestCounter}`,
      cycleDays,
      reminderLeadDays,
      defaultPriceMillimes: 50000,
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
): Promise<any> {
  const response = await api(
    '/visits',
    'POST',
    {
      requestId: crypto.randomUUID(),
      phone: '22123456',
      fullName: 'Amira',
      serviceId,
      visitedAt: VISIT_AT,
      ...overrides,
    },
    token,
  );
  expect(response.status).toBe(201);
  return (await readBody(response)) as any;
}

function updateSettings(
  businessId: string,
  fields: Partial<{
    enabled: number;
    automation_enabled: number;
    post_visit_quiet_days: number;
    cooldown_days: number;
    send_window_start_minute: number;
    send_window_end_minute: number;
    timezone: string;
  }>,
): void {
  const entries = Object.entries(fields);
  if (entries.length === 0) return;
  const assignments = entries.map(([key]) => `${key} = ?`).join(', ');
  db.prepare(`UPDATE retention_settings SET ${assignments} WHERE business_id = ?`)
    .bind(...entries.map(([, value]) => value), businessId)
    .run();
}

function customerByPhone(phoneE164: string, businessId: string = alice.businessId) {
  return db.query<{
    id: string;
    business_id: string;
    status: string;
    next_contact_after: string | null;
    do_not_contact_at: string | null;
    do_not_contact_reason: string | null;
  }>(
    'SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ?',
    businessId,
    phoneE164,
  )[0];
}

function cycleById(id: string) {
  return db.query<any>('SELECT * FROM retention_cycles WHERE id = ?', id)[0];
}

function logForCycle(cycleId: string) {
  return db.query<any>(
    `SELECT * FROM retention_logs
     WHERE cycle_id = ? AND channel = 'whatsapp' AND kind = 'reminder'`,
    cycleId,
  )[0];
}

function insertQueuedReminderLog(
  cycle: any,
  options: {
    status?: string;
    attemptCount?: number;
    leaseOwner?: string | null;
    leaseExpiresAt?: string | null;
    providerMessageId?: string | null;
  } = {},
): string {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO retention_logs (
       id, business_id, cycle_id, customer_id, channel, provider, kind,
       locale, message_hash, idempotency_key, status, attempt_count,
       lease_owner, lease_expires_at, provider_message_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'whatsapp', 'meta', 'reminder', 'fr', 'hash', ?, ?, ?,
               ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      cycle.business_id,
      cycle.id,
      cycle.customer_id,
      `retention:${cycle.business_id}:${cycle.id}:whatsapp:reminder`,
      options.status ?? 'retry_wait',
      options.attemptCount ?? 1,
      options.leaseOwner ?? null,
      options.leaseExpiresAt ?? null,
      options.providerMessageId ?? null,
      '2026-03-10T09:00:00.000Z',
      '2026-03-10T09:00:00.000Z',
    )
    .run();
  return id;
}

beforeEach(async () => {
  requestCounter = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXED_NOW));
  testEnv = createTestEnv();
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

  const bootstrapResponse = await api('/bootstrap');
  expect(bootstrapResponse.status).toBe(200);

  updateSettings(alice.businessId, {
    enabled: 1,
    automation_enabled: 1,
    post_visit_quiet_days: 0,
    cooldown_days: 7,
    send_window_start_minute: 0,
    send_window_end_minute: 1440,
    timezone: 'UTC',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  db.close();
});

describe('retention automation dispatcher', () => {
  it('sends a due reminder, updates cycle/log/customer, audits and is idempotent', async () => {
    const service = await createService();
    const visit = await recordVisit(service.id);
    const cycle = visit.cycle;
    const persistedCycle = cycleById(cycle.id);

    stubFetch(() => okMeta('wamid.auto.1'));
    const report = await runAt(FIXED_NOW);

    expect(report).toMatchObject({
      tenants: 1,
      sent: 1,
      retried: 0,
      failed: 0,
      suppressed: 0,
      ambiguous: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = metaCall();
    expect(call.url).toBe(
      'https://graph.facebook.com/v20.0/111222333444555/messages',
    );
    expect(call.body.to).toBe('+21622123456');
    expect(call.body.template).toEqual({
      name: 'retention_winback',
      language: { code: 'fr' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: 'Amira' },
            { type: 'text', text: service.name },
            { type: 'text', text: 'Alice Beauty' },
            { type: 'text', text: persistedCycle.due_date },
          ],
        },
      ],
    });

    const log = logForCycle(cycle.id);
    expect(log).toMatchObject({
      channel: 'whatsapp',
      provider: 'meta',
      kind: 'reminder',
      status: 'accepted',
      provider_message_id: 'wamid.auto.1',
      attempt_count: 1,
      locale: 'fr',
      sent_at: FIXED_NOW,
    });
    expect(log.lease_owner).toBeNull();
    expect(log.lease_expires_at).toBeNull();
    expect(log.message_hash).toMatch(/^[0-9a-f]{64}$/);

    const updatedCycle = cycleById(cycle.id);
    expect(updatedCycle).toMatchObject({
      status: 'sent',
      contacted_channel: 'whatsapp',
      first_sent_at: FIXED_NOW,
      attribution_expires_on: '2026-04-09',
    });

    expect(customerByPhone('+21622123456')?.next_contact_after).toBe(
      '2026-03-17T10:00:00.000Z',
    );
    const audit = db.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE business_id = ? AND action = 'retention.auto.sent'`,
      alice.businessId,
    );
    expect(audit).toHaveLength(1);

    const second = await runAt('2026-03-10T10:01:00.000Z');
    expect(second.sent).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cycleById(cycle.id).status).toBe('sent');

    // Delivery receipts feed the delivered KPI for the period.
    const kpiBefore = await readBody(await api('/kpis?from=2026-03-01&to=2026-03-31'));
    expect(kpiBefore.kpis.delivered).toBe(0);
    db.prepare(
      `UPDATE retention_logs SET status = 'delivered', delivered_at = ? WHERE id = ?`,
    )
      .bind(FIXED_NOW, log.id)
      .run();
    const kpiAfter = await readBody(await api('/kpis?from=2026-03-01&to=2026-03-31'));
    expect(kpiAfter.kpis.delivered).toBe(1);
    expect(kpiAfter.kpis.contacted).toBe(1);
  });

  it('honors tenant enable flags, send window/timezone, quiet days and cooldown', async () => {
    const service = await createService();
    const visit = await recordVisit(service.id);
    const cycle = visit.cycle;
    stubFetch(() => okMeta());

    updateSettings(alice.businessId, { automation_enabled: 0 });
    expect((await runAt(FIXED_NOW)).tenants).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    updateSettings(alice.businessId, { enabled: 0, automation_enabled: 1 });
    expect((await runAt(FIXED_NOW)).tenants).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    updateSettings(alice.businessId, { enabled: 1, automation_enabled: 1 });
    // 10:00 UTC in Europe/Paris is 11:00 (minute 660). End is exclusive.
    updateSettings(alice.businessId, {
      timezone: 'Europe/Paris',
      send_window_start_minute: 600,
      send_window_end_minute: 660,
    });
    const closed = await runAt(FIXED_NOW);
    expect(closed.skipped).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // Opening the window at 11:00 local lets it through.
    updateSettings(alice.businessId, {
      send_window_start_minute: 660,
      send_window_end_minute: 661,
    });
    const open = await runAt(FIXED_NOW);
    expect(open.sent).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cycleById(cycle.id).status).toBe('sent');

    // Fresh tenant state for the remaining gates.
    const visit2 = await recordVisit(service.id, { phone: '22123457' });
    const cycle2 = visit2.cycle;
    const customer2 = customerByPhone('+21622123457');
    updateSettings(alice.businessId, {
      timezone: 'UTC',
      send_window_start_minute: 0,
      send_window_end_minute: 1440,
      post_visit_quiet_days: 30,
    });
    expect((await runAt('2026-03-10T10:02:00.000Z')).sent).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cycleById(cycle2.id).status).toBe('pending');

    updateSettings(alice.businessId, { post_visit_quiet_days: 0 });
    db.prepare(
      `UPDATE retention_customers SET next_contact_after = ? WHERE id = ? AND business_id = ?`,
    )
      .bind('2026-03-11T00:00:00.000Z', customer2!.id, alice.businessId)
      .run();
    expect((await runAt('2026-03-10T10:03:00.000Z')).sent).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    db.prepare(
      `UPDATE retention_customers SET next_contact_after = ? WHERE id = ? AND business_id = ?`,
    )
      .bind(null, customer2!.id, alice.businessId)
      .run();
    const sentAgain = await runAt('2026-03-10T10:04:00.000Z');
    expect(sentAgain.sent).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(customerByPhone('+21622123456')?.next_contact_after).toBe(
      '2026-03-17T10:00:00.000Z',
    );
  });

  it('skips Do-Not-Contact, revoked WhatsApp consent, archived customers and expired/not-due cycles', async () => {
    const service = await createService();
    const dncVisit = await recordVisit(service.id, { phone: '22000001', fullName: 'DNC' });
    const revokedVisit = await recordVisit(service.id, { phone: '22000002', fullName: 'Revoked' });
    const archivedVisit = await recordVisit(service.id, { phone: '22000003', fullName: 'Archived' });
    const controlVisit = await recordVisit(service.id, { phone: '22000004', fullName: 'Control' });

    db.prepare(
      `UPDATE retention_customers
       SET do_not_contact_at = ?, do_not_contact_reason = 'manual'
       WHERE id = ? AND business_id = ?`,
    )
      .bind('2026-03-01T00:00:00.000Z', customerByPhone('+21622000001')!.id, alice.businessId)
      .run();

    db.prepare(
      `INSERT INTO retention_customer_consents
         (id, business_id, customer_id, channel, status, source, occurred_at, updated_at)
       VALUES (?, ?, ?, 'whatsapp', 'revoked', 'merchant_dashboard', ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        alice.businessId,
        customerByPhone('+21622000002')!.id,
        FIXED_NOW,
        FIXED_NOW,
      )
      .run();

    db.prepare(
      `INSERT INTO retention_customer_consents
         (id, business_id, customer_id, channel, status, source, occurred_at, updated_at)
       VALUES (?, ?, ?, 'whatsapp', 'granted', 'merchant_dashboard', ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        alice.businessId,
        customerByPhone('+21622000004')!.id,
        FIXED_NOW,
        FIXED_NOW,
      )
      .run();

    db.prepare(
      `UPDATE retention_customers SET status = 'archived' WHERE id = ? AND business_id = ?`,
    )
      .bind(customerByPhone('+21622000003')!.id, alice.businessId)
      .run();

    const expiredVisit = await recordVisit(service.id, { phone: '22000005', fullName: 'Expired' });
    db.prepare(
      `UPDATE retention_cycles SET send_by_date = '2026-03-09' WHERE id = ? AND business_id = ?`,
    )
      .bind(expiredVisit.cycle.id, alice.businessId)
      .run();

    const notDueVisit = await recordVisit(service.id, { phone: '22000006', fullName: 'Not Due' });
    db.prepare(
      `UPDATE retention_cycles SET remind_from_date = '2026-03-11' WHERE id = ? AND business_id = ?`,
    )
      .bind(notDueVisit.cycle.id, alice.businessId)
      .run();

    stubFetch(() => okMeta('wamid.control'));
    const report = await runAt(FIXED_NOW);

    expect(report.sent).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(metaCall().body.to).toBe('+21622000004');

    expect(logForCycle(controlVisit.cycle.id)?.status).toBe('accepted');
    for (const skipped of [dncVisit, revokedVisit, archivedVisit, expiredVisit, notDueVisit]) {
      expect(logForCycle(skipped.cycle.id)).toBeUndefined();
      expect(cycleById(skipped.cycle.id).status).toBe('pending');
    }
  });

  it('suppresses queued logs for a permanent blocker', async () => {
    const service = await createService();
    const visit = await recordVisit(service.id);
    const cycle = cycleById(visit.cycle.id);
    const logId = insertQueuedReminderLog(cycle, { status: 'retry_wait' });
    db.prepare(
      `UPDATE retention_customers
       SET do_not_contact_at = ?, do_not_contact_reason = 'merchant_dashboard'
       WHERE id = ? AND business_id = ?`,
    )
      .bind(FIXED_NOW, cycle.customer_id, alice.businessId)
      .run();

    stubFetch(() => okMeta());
    const report = await runAt(FIXED_NOW);
    expect(report.suppressed).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    const log = db.query<any>('SELECT * FROM retention_logs WHERE id = ?', logId)[0];
    expect(log).toMatchObject({
      status: 'suppressed',
      error_class: 'do_not_contact',
      lease_owner: null,
      lease_expires_at: null,
      next_attempt_at: null,
    });
  });

  it('retries retryable errors with bounded backoff and marks the log failed after max attempts', async () => {
    const service = await createService();
    const visit = await recordVisit(service.id);
    const cycle = visit.cycle;

    stubFetch(() => errorMeta(500, {}));

    const first = await runAt(FIXED_NOW);
    expect(first.retried).toBe(1);
    expect(first.failed).toBe(0);
    // sendTemplateMessage performs its own two retries (3 fetch calls total).
    expect(fetchMock).toHaveBeenCalledTimes(3);
    let log = logForCycle(cycle.id);
    expect(log).toMatchObject({
      status: 'retry_wait',
      attempt_count: 1,
      error_class: 'provider_5xx',
      error_code: '500',
      next_attempt_at: '2026-03-10T10:15:00.000Z',
    });
    expect(log.lease_owner).toBeNull();
    expect(cycleById(cycle.id).status).toBe('pending');

    // Before next_attempt_at: skipped without a new provider call.
    const early = await runAt('2026-03-10T10:05:00.000Z');
    expect(early.retried).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(logForCycle(cycle.id).attempt_count).toBe(1);

    const second = await runAt('2026-03-10T10:16:00.000Z');
    expect(second.retried).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    log = logForCycle(cycle.id);
    expect(log).toMatchObject({
      status: 'retry_wait',
      attempt_count: 2,
      next_attempt_at: '2026-03-10T11:16:00.000Z',
    });

    const third = await runAt('2026-03-10T11:17:00.000Z');
    expect(third.failed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(9);
    log = logForCycle(cycle.id);
    expect(log).toMatchObject({
      status: 'failed',
      attempt_count: 3,
      error_class: 'provider_5xx',
      failed_at: '2026-03-10T11:17:00.000Z',
      next_attempt_at: null,
    });
    expect(log.lease_owner).toBeNull();

    const after = await runAt('2026-03-10T12:00:00.000Z');
    expect(after.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(9);
    expect(cycleById(cycle.id).status).toBe('pending');
  });

  it('stops a tenant on auth and template-blocked failures, and marks client errors failed', async () => {
    const service = await createService();
    const firstVisit = await recordVisit(service.id, { phone: '22123456' });
    const secondVisit = await recordVisit(service.id, { phone: '22123457' });

    stubFetch(() => errorMeta(401, {}));
    const authReport = await runAt(FIXED_NOW);
    expect(authReport.failed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logForCycle(firstVisit.cycle.id)).toMatchObject({
      status: 'failed',
      error_class: 'auth',
      error_code: '401',
    });
    expect(logForCycle(secondVisit.cycle.id)).toBeUndefined();
    expect(cycleById(secondVisit.cycle.id).status).toBe('pending');

    stubFetch(() => errorMeta(400, { error: { code: 131047 } }));
    const templateReport = await runAt('2026-03-10T10:02:00.000Z');
    expect(templateReport.failed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logForCycle(secondVisit.cycle.id)).toMatchObject({
      status: 'failed',
      error_class: 'template',
      error_code: '131047',
    });

    const thirdVisit = await recordVisit(service.id, { phone: '22123458' });
    stubFetch(() => errorMeta(400, { error: { code: 100 } }));
    const clientReport = await runAt('2026-03-10T10:03:00.000Z');
    expect(clientReport.failed).toBe(1);
    expect(logForCycle(thirdVisit.cycle.id)).toMatchObject({
      status: 'failed',
      error_class: 'client',
      error_code: '100',
    });
  });

  it('does nothing when WhatsApp is unconfigured or no provider template name can be resolved', async () => {
    const service = await createService();
    const visit = await recordVisit(service.id);
    stubFetch(() => okMeta());

    const unconfigured = { ...(env as any), WHATSAPP_TOKEN: undefined } as Env;
    vi.useRealTimers();
    const unconfiguredReport = await runRetentionAutomation(unconfigured, new Date(FIXED_NOW));
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    expect(unconfiguredReport.tenants).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logForCycle(visit.cycle.id)).toBeUndefined();

    const withoutTemplate = {
      ...(env as any),
      RETENTION_WHATSAPP_TEMPLATE_NAME: '',
    } as Env;
    const report = await runAtWithEnv(withoutTemplate, FIXED_NOW);
    expect(report.sent).toBe(0);
    expect(report.skipped).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logForCycle(visit.cycle.id)).toBeUndefined();
    expect(cycleById(visit.cycle.id).status).toBe('pending');
  });

  it('reaps expired sending leases as ambiguous without duplicate sends and keeps active leases', async () => {
    const service = await createService();
    const staleVisit = await recordVisit(service.id, { phone: '22123456' });
    const staleCycle = cycleById(staleVisit.cycle.id);
    const staleLogId = insertQueuedReminderLog(staleCycle, {
      status: 'sending',
      attemptCount: 1,
      leaseOwner: 'crashed-worker',
      leaseExpiresAt: '2026-03-10T09:55:00.000Z',
    });

    const activeVisit = await recordVisit(service.id, { phone: '22123457' });
    const activeCycle = cycleById(activeVisit.cycle.id);
    const activeLogId = insertQueuedReminderLog(activeCycle, {
      status: 'sending',
      attemptCount: 1,
      leaseOwner: 'live-worker',
      leaseExpiresAt: '2026-03-10T10:05:00.000Z',
    });

    stubFetch(() => okMeta());
    const report = await runAt(FIXED_NOW);
    expect(report.ambiguous).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();

    const staleLog = db.query<any>('SELECT * FROM retention_logs WHERE id = ?', staleLogId)[0];
    expect(staleLog).toMatchObject({
      status: 'ambiguous',
      error_class: 'lease_expired',
      lease_owner: null,
      lease_expires_at: null,
    });
    const activeLog = db.query<any>('SELECT * FROM retention_logs WHERE id = ?', activeLogId)[0];
    expect(activeLog).toMatchObject({
      status: 'sending',
      lease_owner: 'live-worker',
      lease_expires_at: '2026-03-10T10:05:00.000Z',
    });
    expect(cycleById(staleCycle.id).status).toBe('pending');
    expect(cycleById(activeCycle.id).status).toBe('pending');
  });

  it('backs off without burning an attempt when the pacing gate is closed, then resumes', async () => {
    const service = await createService();
    const first = await recordVisit(service.id, { phone: '22123456' });
    const second = await recordVisit(service.id, { phone: '22123457' });
    stubFetch(() => okMeta('wamid.paced'));

    testEnv.WHATSAPP_PACING.block(60_000);
    const blocked = await runAt(FIXED_NOW);
    expect(blocked.retried).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    const firstLog = logForCycle(first.cycle.id);
    expect(firstLog).toMatchObject({
      status: 'retry_wait',
      attempt_count: 0,
      next_attempt_at: '2026-03-10T10:01:00.000Z',
    });
    expect(logForCycle(second.cycle.id)).toBeUndefined();

    testEnv.WHATSAPP_PACING.unblock();
    const resumed = await runAt('2026-03-10T10:02:00.000Z');
    expect(resumed.sent).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logForCycle(first.cycle.id)).toMatchObject({
      status: 'accepted',
      attempt_count: 1,
    });
    expect(logForCycle(second.cycle.id)).toMatchObject({
      status: 'accepted',
      attempt_count: 1,
    });
  });

  it('reports 429 rate limits to the pacing circuit and stops the tenant', async () => {
    const service = await createService();
    const first = await recordVisit(service.id, { phone: '22123456' });
    const second = await recordVisit(service.id, { phone: '22123457' });
    let attempt = 0;
    stubFetch(() => {
      attempt += 1;
      // The exponential sleeps honour Retry-After from the previous response;
      // keep those tiny while the final 429 still reports a 30s Retry-After.
      return errorMeta(429, {}, { 'retry-after': attempt < 3 ? '0' : '30' });
    });

    const report = await runAt(FIXED_NOW);
    expect(report.retried).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(logForCycle(first.cycle.id)).toMatchObject({
      status: 'retry_wait',
      attempt_count: 1,
      error_class: 'rate_limited',
      next_attempt_at: '2026-03-10T10:15:00.000Z',
    });
    expect(logForCycle(second.cycle.id)).toBeUndefined();
    expect(cycleById(second.cycle.id).status).toBe('pending');

    const gate = testEnv.WHATSAPP_PACING.getByName('gate');
    expect(await gate.waitMs()).toBe(30_000);
  });

  it('resolves provider template metadata, variable order, language mapping and dedicated channel rows', async () => {
    const service = await createService();
    await recordVisit(service.id, { phone: '22123456', fullName: 'Amira' });
    const arVisit = await recordVisit(service.id, { phone: '22123457', fullName: 'Sonia' });

    const templates = await readBody(await api('/templates'));
    const frTemplate = templates.templates.find((template: any) => template.locale === 'fr');
    const arTemplate = templates.templates.find((template: any) => template.locale === 'ar-TN');
    expect(frTemplate).toBeDefined();
    expect(arTemplate).toBeDefined();

    expect(
      (
        await api('/templates/winback/manual_whatsapp/fr', 'PUT', {
          body: frTemplate.body,
          providerTemplateName: 'winback_fr_meta',
          providerTemplateLocale: 'fr_FR',
          providerVariables: ['business_name', 'client_name'],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api('/templates/winback/manual_whatsapp/ar-TN', 'PUT', {
          body: arTemplate.body,
          providerTemplateName: 'winback_ar_meta',
          providerVariables: ['client_name', 'due_date'],
        })
      ).status,
    ).toBe(200);

    db.prepare(
      `UPDATE retention_customers SET preferred_locale = 'ar-TN' WHERE id = ? AND business_id = ?`,
    )
      .bind(customerByPhone('+21622123457')!.id, alice.businessId)
      .run();

    stubFetch(() => okMeta('wamid.provider'));
    const report = await runAt(FIXED_NOW);
    expect(report.sent).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const calls = [metaCall(0), metaCall(1)];
    const frCall = calls.find((call) => call.body.to === '+21622123456');
    const arCall = calls.find((call) => call.body.to === '+21622123457');
    expect(frCall?.body.template).toEqual({
      name: 'winback_fr_meta',
      language: { code: 'fr_FR' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: 'Alice Beauty' },
            { type: 'text', text: 'Amira' },
          ],
        },
      ],
    });
    // ar-TN without providerTemplateLocale maps to Meta's `ar`.
    expect(arCall?.body.template).toEqual({
      name: 'winback_ar_meta',
      language: { code: 'ar' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: 'Sonia' },
            { type: 'text', text: arVisit.cycle.dueDate },
          ],
        },
      ],
    });

    // A dedicated `whatsapp` channel row shadows the manual row.
    const dedicatedVisit = await recordVisit(service.id, { phone: '22123458', fullName: 'Dedicated' });
    db.prepare(
      `INSERT INTO retention_templates (
         id, business_id, key, channel, locale, variant_key, body,
         provider_template_name, provider_template_locale, provider_variables,
         status, version, active, created_at, updated_at
       ) VALUES (?, ?, 'winback', 'whatsapp', 'fr', 'A', 'Dedicated {{client_name}}',
                 'winback_dedicated', 'fr_MA', '["service_name","client_name"]',
                 'active', 1, 1, ?, ?)`,
    )
      .bind(crypto.randomUUID(), alice.businessId, FIXED_NOW, FIXED_NOW)
      .run();

    const second = await runAt('2026-03-10T10:02:00.000Z');
    expect(second.sent).toBe(1);
    const dedicatedCall = metaCall(fetchMock.mock.calls.length - 1);
    expect(dedicatedCall.body.to).toBe('+21622123458');
    expect(dedicatedCall.body.template).toEqual({
      name: 'winback_dedicated',
      language: { code: 'fr_MA' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: service.name },
            { type: 'text', text: 'Dedicated' },
          ],
        },
      ],
    });
    expect(dedicatedVisit.cycle.dueDate).toBe('2026-03-10');
  });

  it('keeps tenants isolated: only enabled tenants send their own cycles', async () => {
    const aliceService = await createService();
    const aliceVisit = await recordVisit(aliceService.id, { phone: '22123456' });

    const bobBootstrap = await api('/bootstrap', 'GET', undefined, bob.token);
    expect(bobBootstrap.status).toBe(200);
    updateSettings(bob.businessId, {
      automation_enabled: 0,
      post_visit_quiet_days: 0,
      send_window_start_minute: 0,
      send_window_end_minute: 1440,
    });
    const bobServiceResponse = await api(
      '/services',
      'POST',
      {
        name: 'Bob Cut',
        cycleDays: 21,
        reminderLeadDays: 5,
        defaultPriceMillimes: 50000,
      },
      bob.token,
    );
    expect(bobServiceResponse.status).toBe(201);
    const bobService = (await readBody(bobServiceResponse)).service;
    const bobVisit = await recordVisit(bobService.id, { phone: '22123456' }, bob.token);

    stubFetch(() => okMeta('wamid.alice'));
    const first = await runAt(FIXED_NOW);
    expect(first.sent).toBe(1);
    expect(metaCall(0).body.template.components[0].parameters[2].text).toBe('Alice Beauty');
    expect(cycleById(aliceVisit.cycle.id).status).toBe('sent');
    expect(cycleById(bobVisit.cycle.id).status).toBe('pending');
    expect(logForCycle(bobVisit.cycle.id)).toBeUndefined();

    updateSettings(bob.businessId, { automation_enabled: 1 });
    stubFetch(() => okMeta('wamid.bob'));
    const second = await runAt('2026-03-10T10:02:00.000Z');
    expect(second.sent).toBe(1);
    expect(metaCall(0).body.to).toBe('+21622123456');
    expect(metaCall(0).body.template.components[0].parameters[2].text).toBe('Bob Barber');
    expect(cycleById(bobVisit.cycle.id).status).toBe('sent');
  });

  it('purges only old terminal retention logs in reconcile GC', async () => {
    const service = await createService();
    const oldVisit = await recordVisit(service.id, { phone: '22123456' });
    const oldCycle = cycleById(oldVisit.cycle.id);
    const oldTerminalId = insertQueuedReminderLog(oldCycle, { status: 'accepted' });
    db.prepare(`UPDATE retention_logs SET updated_at = ? WHERE id = ?`)
      .bind('2025-09-01T00:00:00.000Z', oldTerminalId)
      .run();

    const activeVisit = await recordVisit(service.id, { phone: '22123457' });
    const activeCycle = cycleById(activeVisit.cycle.id);
    const oldActiveId = insertQueuedReminderLog(activeCycle, { status: 'retry_wait' });
    db.prepare(`UPDATE retention_logs SET updated_at = ? WHERE id = ?`)
      .bind('2025-09-01T00:00:00.000Z', oldActiveId)
      .run();

    const freshVisit = await recordVisit(service.id, { phone: '22123458' });
    const freshCycle = cycleById(freshVisit.cycle.id);
    const freshTerminalId = insertQueuedReminderLog(freshCycle, { status: 'delivered' });

    await runReconcile(env);

    const remaining = db
      .query<{ id: string }>(`SELECT id FROM retention_logs WHERE id IN (?, ?, ?)`, oldTerminalId, oldActiveId, freshTerminalId)
      .map((row) => row.id);
    expect(remaining.sort()).toEqual([oldActiveId, freshTerminalId].sort());
  });
});

async function runAtWithEnv(targetEnv: Env, nowIso: string) {
  vi.useRealTimers();
  try {
    return await runRetentionAutomation(targetEnv, new Date(nowIso));
  } finally {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
  }
}
