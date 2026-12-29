import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';
import { handleRetentionRoute } from '../features/retention';
import { sha256Hex } from '../lib/crypto';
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
      name: `Service ${requestCounter}`,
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
): Promise<{ response: Response; payload: any }> {
  const response = await api(
    '/visits',
    'POST',
    {
      requestId: crypto.randomUUID(),
      phone: '22123456',
      fullName: 'Amira',
      serviceId,
      ...overrides,
    },
    token,
  );
  const payload = response.status === 201 || response.status === 200 ? await readBody(response) : null;
  return { response, payload };
}

async function manualSend(
  cycleId: string,
  token: string = alice.token,
): Promise<{ link: any; cycle: any }> {
  const linkResponse = await api(`/cycles/${cycleId}/manual-link`, 'POST', {}, token);
  expect(linkResponse.status).toBe(200);
  const link = await readBody(linkResponse);
  const confirmResponse = await api(
    `/cycles/${cycleId}/manual-confirm`,
    'POST',
    { logId: link.logId },
    token,
  );
  expect(confirmResponse.status).toBe(200);
  const cycle = (await readBody(confirmResponse)).cycle;
  return { link, cycle };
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
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO business_members (id, business_id, user_id, role, created_at)
     VALUES (?, ?, ?, 'STAFF', ?)`,
  )
    .bind(crypto.randomUUID(), alice.businessId, staff.userId, now)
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

describe('retention routing, auth and provisioning', () => {
  it('returns no-store JSON errors for 401, 403, 404, 405 and malformed bodies', async () => {
    const unauth = await api('/bootstrap', 'GET', undefined, '');
    expect(unauth.status).toBe(401);
    expectNoStore(unauth);
    const unauthBody = await readBody(unauth);
    expect(unauthBody.success).toBe(false);
    expect(unauthBody.message).toBeTruthy();
    expect(unauthBody.error).toBe(unauthBody.message);

    const noBusiness = await seedMerchant(db, { withBusiness: false });
    const forbidden = await api('/bootstrap', 'GET', undefined, noBusiness.token);
    expect(forbidden.status).toBe(403);
    expectNoStore(forbidden);
    expect((await readBody(forbidden)).success).toBe(false);

    const notFound = await api('/does-not-exist');
    expect(notFound.status).toBe(404);
    expectNoStore(notFound);

    const wrongMethod = await api('/bootstrap', 'PUT', {});
    expect(wrongMethod.status).toBe(405);
    expectNoStore(wrongMethod);
    expect(wrongMethod.headers.get('allow')).toContain('GET');

    const malformed = await handleRetentionRoute(
      new Request('https://example.test/api/retention/services', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${alice.token}`,
          'content-type': 'application/json',
        },
        body: '{not-json',
      }),
      env,
    );
    expect(malformed.status).toBe(400);
    expectNoStore(malformed);
    expect((await readBody(malformed)).success).toBe(false);
  });

  it('provisions defaults and templates idempotently on first tenant request', async () => {
    const first = await api('/bootstrap');
    expect(first.status).toBe(200);
    expectNoStore(first);
    const payload = await readBody(first);

    expect(payload.success).toBe(true);
    expect(payload.business).toEqual({ name: 'Alice Beauty', timezone: 'UTC' });
    expect(payload.settings).toMatchObject({
      enabled: true,
      timezone: 'UTC',
      defaultLocale: 'fr',
      fallbackLocale: 'fr',
      windowStartMinute: 600,
      windowEndMinute: 1200,
      automationEnabled: false,
      cooldownDays: 14,
      postVisitQuietDays: 7,
      attributionWindowDays: 30,
      overdueGraceDays: 14,
      currency: 'TND',
      bookingUrl: null,
    });
    expect(payload.today).toBe('2026-03-10');
    expect(payload.capabilities).toEqual({ manualWhatsApp: true, automated: true });
    expect(payload.permissions).toEqual({ canManage: true });
    expect(payload.services).toEqual([]);
    expect(payload.templates).toHaveLength(3);
    expect(payload.templates.map((t: any) => t.locale).sort()).toEqual(['ar-TN', 'en', 'fr']);
    for (const template of payload.templates) {
      expect(template).toMatchObject({
        key: 'winback',
        channel: 'manual_whatsapp',
        variantKey: 'A',
        active: true,
        version: 1,
      });
      expect(template.body).toContain('{{client_name}}');
      expect(template.body).toContain('{{due_date}}');
    }

    const second = await api('/bootstrap');
    expect(second.status).toBe(200);
    const settingsCount = db.query<{ count: number }>(
      `SELECT COUNT(*) AS count FROM retention_settings WHERE business_id = ?`,
      alice.businessId,
    )[0].count;
    const templateCount = db.query<{ count: number }>(
      `SELECT COUNT(*) AS count FROM retention_templates WHERE business_id = ?`,
      alice.businessId,
    )[0].count;
    expect(settingsCount).toBe(1);
    expect(templateCount).toBe(3);
  });

  it('falls back to Africa/Tunis when the business timezone is invalid', async () => {
    const carol = await seedMerchant(db, {
      email: 'carol@example.test',
      businessName: 'Carol Studio',
    });
    db.prepare(`UPDATE businesses SET timezone = 'Mars/Olympus' WHERE id = ?`)
      .bind(carol.businessId)
      .run();

    const response = await api('/bootstrap', 'GET', undefined, carol.token);
    expect(response.status).toBe(200);
    const payload = await readBody(response);
    expect(payload.settings.timezone).toBe('Africa/Tunis');
    expect(payload.business.timezone).toBe('Africa/Tunis');
  });
});

describe('retention permissions', () => {
  it('restricts owner-only operations while allowing members to run the manual workflow', async () => {
    const staff = await addStaff();
    const service = await createService({ name: 'Gel Nails', reminderLeadDays: 5 });
    const service2 = await createService({ name: 'Facial', cycleDays: 21, reminderLeadDays: 5 });

    // Staff can read configuration and run support operations.
    const bootstrap = await api('/bootstrap', 'GET', undefined, staff.token);
    expect(bootstrap.status).toBe(200);
    expect((await readBody(bootstrap)).permissions.canManage).toBe(false);

    expect((await api('/settings', 'GET', undefined, staff.token)).status).toBe(200);
    expect((await api('/services', 'GET', undefined, staff.token)).status).toBe(200);
    expect((await api('/templates', 'GET', undefined, staff.token)).status).toBe(200);
    expect(
      (
        await api(
          '/templates/preview',
          'POST',
          { body: 'Hi {{client_name}}', locale: 'en' },
          staff.token,
        )
      ).status,
    ).toBe(200);
    expect((await api('/queue', 'GET', undefined, staff.token)).status).toBe(200);
    expect((await api('/kpis', 'GET', undefined, staff.token)).status).toBe(200);
    expect((await api('/customers', 'GET', undefined, staff.token)).status).toBe(200);

    // Owner-only writes are rejected for staff.
    expect((await api('/settings', 'PUT', { cooldownDays: 10 }, staff.token)).status).toBe(403);
    expect(
      (
        await api(
          '/services',
          'POST',
          { name: 'Blocked', cycleDays: 10, reminderLeadDays: 1, defaultPriceMillimes: 0 },
          staff.token,
        )
      ).status,
    ).toBe(403);
    expect(
      (await api(`/services/${service.id}`, 'PATCH', { name: 'Nope' }, staff.token)).status,
    ).toBe(403);
    expect((await api(`/services/${service.id}`, 'DELETE', undefined, staff.token)).status).toBe(403);
    expect(
      (
        await api(
          `/templates/winback/manual_whatsapp/fr`,
          'PUT',
          { body: 'Nope' },
          staff.token,
        )
      ).status,
    ).toBe(403);

    // Staff can log visits and manage the queue.
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });
    const visit = await recordVisit(
      service.id,
      {
        phone: '23123456',
        fullName: 'Sami',
        visitedAt: '2026-02-17T09:00:00.000Z',
      },
      staff.token,
    );
    expect(visit.response.status).toBe(201);
    const visitId = visit.payload.visit.id;

    expect((await api('/visits', 'GET', undefined, staff.token)).status).toBe(200);
    expect((await api(`/visits/${visitId}`, 'PATCH', { amountMillimes: 1 }, staff.token)).status).toBe(
      403,
    );
    expect(
      (await api(`/visits/${visitId}`, 'DELETE', { reason: 'nope' }, staff.token)).status,
    ).toBe(403);

    const customerId = visit.payload.customer.id;
    const detail = await api(`/customers/${customerId}`, 'GET', undefined, staff.token);
    expect(detail.status).toBe(200);
    expect((await api(`/customers/${customerId}`, 'PATCH', { fullName: 'Sami B.' }, staff.token)).status).toBe(
      200,
    );

    const cycleId = visit.payload.cycle.id;
    const staffLink = await api(`/cycles/${cycleId}/manual-link`, 'POST', {}, staff.token);
    expect(staffLink.status).toBe(200);
    const staffLinkBody = await readBody(staffLink);
    const staffConfirm = await api(
      `/cycles/${cycleId}/manual-confirm`,
      'POST',
      { logId: staffLinkBody.logId },
      staff.token,
    );
    expect(staffConfirm.status).toBe(200);
    expect((await api(`/cycles/${cycleId}/logs`, 'GET', undefined, staff.token)).status).toBe(200);

    // Skip is open to members too.
    const secondVisit = await recordVisit(
      service2.id,
      {
        phone: '24123456',
        fullName: 'Nour',
        visitedAt: '2026-02-17T09:00:00.000Z',
      },
      staff.token,
    );
    expect(secondVisit.response.status).toBe(201);
    const skip = await api(
      `/cycles/${secondVisit.payload.cycle.id}/skip`,
      'POST',
      { reason: 'asked later' },
      staff.token,
    );
    expect(skip.status).toBe(200);
    expect((await readBody(skip)).cycle.status).toBe('skipped');

    // Staff can opt a customer out.
    const optOut = await api(
      `/customers/${customerId}/opt-out`,
      'POST',
      { scope: 'all', source: 'staff_note' },
      staff.token,
    );
    expect(optOut.status).toBe(200);
    expect((await readBody(optOut)).customer.doNotContact).toBe(true);
  });
});

describe('retention settings', () => {
  it('updates settings partially and validates inputs', async () => {
    await api('/bootstrap');
    const response = await api('/settings', 'PUT', {
      enabled: false,
      timezone: 'Europe/Paris',
      defaultLocale: 'en',
      fallbackLocale: 'ar-TN',
      windowStartMinute: 540,
      windowEndMinute: 1320,
      cooldownDays: 10,
      postVisitQuietDays: 3,
      attributionWindowDays: 45,
      overdueGraceDays: 7,
      bookingUrl: 'https://example.test/book',
    });
    expect(response.status).toBe(200);
    const settings = (await readBody(response)).settings;
    expect(settings).toMatchObject({
      enabled: false,
      timezone: 'Europe/Paris',
      defaultLocale: 'en',
      fallbackLocale: 'ar-TN',
      windowStartMinute: 540,
      windowEndMinute: 1320,
      cooldownDays: 10,
      postVisitQuietDays: 3,
      attributionWindowDays: 45,
      overdueGraceDays: 7,
      bookingUrl: 'https://example.test/book',
      automationEnabled: false,
    });

    const fetched = await api('/settings');
    expect((await readBody(fetched)).settings.timezone).toBe('Europe/Paris');

    const clearBooking = await api('/settings', 'PUT', { bookingUrl: null });
    expect(clearBooking.status).toBe(200);
    expect((await readBody(clearBooking)).settings.bookingUrl).toBeNull();

    expect((await api('/settings', 'PUT', { timezone: '+01:00' })).status).toBe(400);
    expect((await api('/settings', 'PUT', { timezone: 'Not/AZone' })).status).toBe(400);
    expect((await api('/settings', 'PUT', { timezone: 'UTC', windowStartMinute: 1300, windowEndMinute: 1200 })).status).toBe(400);
    const automationOn = await api('/settings', 'PUT', { automationEnabled: true });
    expect(automationOn.status).toBe(200);
    expect((await readBody(automationOn)).settings.automationEnabled).toBe(true);
    expect(
      db.query<{ automation_enabled: number }>(
        `SELECT automation_enabled FROM retention_settings WHERE business_id = ?`,
        alice.businessId,
      )[0].automation_enabled,
    ).toBe(1);
    const automationOff = await api('/settings', 'PUT', { automationEnabled: false });
    expect(automationOff.status).toBe(200);
    expect((await readBody(automationOff)).settings.automationEnabled).toBe(false);
    expect((await api('/settings', 'PUT', { bookingUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await api('/settings', 'PUT', {})).status).toBe(400);
    expect((await api('/settings', 'PUT', { defaultLocale: 'de' })).status).toBe(400);

    const audit = db.query<{ metadata: string }>(
      `SELECT metadata FROM audit_logs WHERE business_id = ? AND action = 'retention.settings.updated'`,
      alice.businessId,
    );
    expect(audit.length).toBeGreaterThan(0);
  });
});

describe('retention services', () => {
  it('creates, validates, updates, lists and archives services with pending-cycle skip', async () => {
    const created = await api('/services', 'POST', {
      name: '  Gel Nails  ',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 50000,
    });
    expect(created.status).toBe(201);
    const service = (await readBody(created)).service;
    expect(service).toMatchObject({
      name: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 50000,
      active: true,
      archivedAt: null,
    });

    expect(
      (
        await api('/services', 'POST', {
          name: 'gel nails',
          cycleDays: 21,
          reminderLeadDays: 1,
          defaultPriceMillimes: 0,
        })
      ).status,
    ).toBe(409);
    expect((await api('/services', 'POST', { name: '', cycleDays: 21, reminderLeadDays: 0, defaultPriceMillimes: 0 })).status).toBe(400);
    expect((await api('/services', 'POST', { name: 'Bad', cycleDays: 0, reminderLeadDays: 0, defaultPriceMillimes: 0 })).status).toBe(400);
    expect((await api('/services', 'POST', { name: 'Bad', cycleDays: 10, reminderLeadDays: 11, defaultPriceMillimes: 0 })).status).toBe(400);
    expect((await api('/services', 'POST', { name: 'Bad', cycleDays: 10, reminderLeadDays: 0, defaultPriceMillimes: -1 })).status).toBe(400);

    const patched = await api(`/services/${service.id}`, 'PATCH', {
      name: 'Gel Nails Deluxe',
      cycleDays: 28,
      reminderLeadDays: 4,
      defaultPriceMillimes: 60000,
    });
    expect(patched.status).toBe(200);
    expect((await readBody(patched)).service).toMatchObject({
      name: 'Gel Nails Deluxe',
      cycleDays: 28,
      reminderLeadDays: 4,
      defaultPriceMillimes: 60000,
    });
    expect((await api(`/services/${service.id}`, 'PATCH', { reminderLeadDays: 29 })).status).toBe(400);
    expect((await api(`/services/${service.id}`, 'PATCH', {})).status).toBe(400);
    expect((await api(`/services/${service.id}`, 'PATCH', { name: 'X' }, bob.token)).status).toBe(404);

    const list = await api('/services');
    expect(list.status).toBe(200);
    expect((await readBody(list)).services).toHaveLength(1);
    const bobList = await api('/services', 'GET', undefined, bob.token);
    expect((await readBody(bobList)).services).toHaveLength(0);

    // Create a pending cycle, then archive the service.
    const visit = await recordVisit(service.id, { phone: '22123456', fullName: 'Amira' });
    expect(visit.response.status).toBe(201);
    const cycleId = visit.payload.cycle.id;

    const deleted = await api(`/services/${service.id}`, 'DELETE');
    expect(deleted.status).toBe(200);
    const deletedBody = await readBody(deleted);
    expect(deletedBody.service.active).toBe(false);
    expect(deletedBody.service.archivedAt).toBe(FIXED_NOW);
    const cycleRow = db.query<{ status: string; status_reason: string }>(
      `SELECT status, status_reason FROM retention_cycles WHERE id = ?`,
      cycleId,
    )[0];
    expect(cycleRow).toEqual({ status: 'skipped', status_reason: 'service_archived' });

    expect((await api(`/services/${service.id}`, 'DELETE', undefined, bob.token)).status).toBe(404);
    expect((await api(`/services/${service.id}`, 'PATCH', { name: 'Again' })).status).toBe(409);
    const archivedVisit = await recordVisit(service.id, {
      phone: '23123456',
      fullName: 'Sami',
    });
    expect(archivedVisit.response.status).toBe(404);

    // An archived name can be reused.
    const recreated = await api('/services', 'POST', {
      name: 'Gel Nails Deluxe',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 50000,
    });
    expect(recreated.status).toBe(201);
    const listAfter = await api('/services');
    expect((await readBody(listAfter)).services).toHaveLength(2);
  });
});

describe('retention templates and preview', () => {
  it('lists, updates, validates and previews templates', async () => {
    await api('/bootstrap');
    const list = await api('/templates');
    expect((await readBody(list)).templates).toHaveLength(3);

    const updated = await api('/templates/winback/manual_whatsapp/fr', 'PUT', {
      body: 'Salut {{client_name}} — {{service_name}} le {{due_date}}',
    });
    expect(updated.status).toBe(200);
    const template = (await readBody(updated)).template;
    expect(template).toMatchObject({
      locale: 'fr',
      version: 2,
      active: true,
      body: 'Salut {{client_name}} — {{service_name}} le {{due_date}}',
    });

    const secondUpdate = await api('/templates/winback/manual_whatsapp/fr', 'PUT', {
      body: 'Encore {{client_name}}',
    });
    expect(secondUpdate.status).toBe(200);
    expect((await readBody(secondUpdate)).template.version).toBe(3);

    const providerUpdate = await api('/templates/winback/manual_whatsapp/fr', 'PUT', {
      body: 'Encore {{client_name}}',
      providerTemplateName: 'winback_fr_meta',
      providerTemplateLocale: 'fr_FR',
      providerVariables: ['business_name', 'client_name'],
    });
    expect(providerUpdate.status).toBe(200);
    expect((await readBody(providerUpdate)).template).toMatchObject({
      version: 4,
      providerTemplateName: 'winback_fr_meta',
      providerTemplateLocale: 'fr_FR',
      providerVariables: ['business_name', 'client_name'],
    });

    expect((await api('/templates/winback/manual_whatsapp/fr', 'PUT', { body: '' })).status).toBe(400);
    expect(
      (
        await api('/templates/winback/manual_whatsapp/fr', 'PUT', {
          body: 'x',
          providerVariables: [''],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api('/templates/winback/manual_whatsapp/fr', 'PUT', {
          body: 'x',
          providerVariables: ['not_a_placeholder'],
        })
      ).status,
    ).toBe(400);
    expect((await api('/templates/other/manual_whatsapp/fr', 'PUT', { body: 'x' })).status).toBe(400);
    expect((await api('/templates/winback/sms/fr', 'PUT', { body: 'x' })).status).toBe(400);
    expect((await api('/templates/winback/manual_whatsapp/de', 'PUT', { body: 'x' })).status).toBe(400);

    const preview = await api('/templates/preview', 'POST', {
      body: 'Hi {{client_name}} - {{service_name}} at {{business_name}} due {{due_date}} {{unknown}} {{unknown}}',
      locale: 'en',
    });
    expect(preview.status).toBe(200);
    const previewBody = (await readBody(preview)).preview;
    const expectedText = 'Hi Amira - Gel Nails at Alice Beauty due 2026-03-31  ';
    expect(previewBody.body).toBe(expectedText);
    expect(previewBody.characterCount).toBe(expectedText.length);
    expect(previewBody.warnings).toEqual(['Unknown placeholder: {{unknown}}']);
    expect(previewBody.waUrl).toBe(
      `https://wa.me/21622123456?text=${encodeURIComponent(expectedText)}`,
    );

    const customPreview = await api('/templates/preview', 'POST', {
      body: 'Hello {{ client_name }} / {{service_name}} / {{business_name}} / {{due_date}}',
      sample: {
        customerName: 'Sami',
        serviceName: 'Fade',
        businessName: 'Custom Shop',
        dueDate: '2026-04-01',
      },
    });
    expect(customPreview.status).toBe(200);
    expect((await readBody(customPreview)).preview.body).toBe(
      'Hello Sami / Fade / Custom Shop / 2026-04-01',
    );

    expect((await api('/templates/preview', 'POST', { body: 'x', locale: 'de' })).status).toBe(400);
    expect((await api('/templates/preview', 'POST', { body: 'x', sample: { dueDate: '2026-02-30' } })).status).toBe(400);
    expect((await api('/templates/preview', 'POST', {})).status).toBe(400);
  });
});

describe('retention visit ingestion', () => {
  it('creates a visit, customer and cycle with defaults and replays idempotently', async () => {
    const service = await createService({
      name: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 50000,
    });

    const created = await api('/visits', 'POST', {
      requestId: 'req-ingest-1',
      phone: '22123456',
      fullName: '  Amira  ',
      serviceId: service.id,
      visitedAt: '2026-03-10T09:00:00.000Z',
    });
    expect(created.status).toBe(201);
    expectNoStore(created);
    const payload = await readBody(created);
    expect(payload).toMatchObject({
      success: true,
      replay: false,
      closedCycles: [],
      attribution: null,
    });
    expect(payload.visit).toMatchObject({
      customerId: payload.customer.id,
      serviceId: service.id,
      visitedAt: '2026-03-10T09:00:00.000Z',
      localDate: '2026-03-10',
      timezone: 'UTC',
      serviceName: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 5,
      amountMillimes: 50000,
      refundedMillimes: 0,
      effectiveAmountMillimes: 50000,
      status: 'active',
      requestId: 'req-ingest-1',
    });
    expect(payload.customer).toMatchObject({
      fullName: 'Amira',
      phone: '+21622123456',
      email: null,
      preferredLocale: 'fr',
      doNotContact: false,
      nextContactAfter: '2026-03-17T09:00:00.000Z',
      status: 'active',
    });
    expect(payload.cycle).toMatchObject({
      customerId: payload.customer.id,
      serviceId: service.id,
      sourceVisitId: payload.visit.id,
      status: 'pending',
      statusReason: null,
      dueDate: '2026-03-31',
      remindFromDate: '2026-03-26',
      sendByDate: '2026-04-14',
      attributionExpiresOn: null,
      firstSentAt: null,
      contactedChannel: null,
      convertedVisitId: null,
      conversionType: null,
      convertedAt: null,
      recoveredAmountMillimes: 0,
    });

    // Replay with the same requestId returns the original records and writes nothing.
    const replay = await api('/visits', 'POST', {
      requestId: 'req-ingest-1',
      phone: '+33612345678',
      fullName: 'Someone Else',
      serviceId: service.id,
      amountMillimes: 999,
    });
    expect(replay.status).toBe(200);
    const replayBody = await readBody(replay);
    expect(replayBody).toMatchObject({
      replay: true,
      closedCycles: [],
      attribution: null,
    });
    expect(replayBody.visit.id).toBe(payload.visit.id);
    expect(replayBody.customer.id).toBe(payload.customer.id);
    expect(replayBody.cycle.id).toBe(payload.cycle.id);
    expect(
      db.query<{ count: number }>(
        `SELECT COUNT(*) AS count FROM retention_visits WHERE business_id = ?`,
        alice.businessId,
      )[0].count,
    ).toBe(1);

    // Existing customers keep their stored name; local phone form matches too.
    const second = await api('/visits', 'POST', {
      requestId: 'req-ingest-2',
      phone: '022123456',
      fullName: 'Different Name',
      serviceId: service.id,
      visitedAt: '2026-03-10T08:00:00.000Z',
    });
    expect(second.status).toBe(201);
    const secondBody = await readBody(second);
    expect(secondBody.customer.id).toBe(payload.customer.id);
    expect(secondBody.customer.fullName).toBe('Amira');
    expect(secondBody.closedCycles).toHaveLength(1);
    expect(secondBody.closedCycles[0]).toMatchObject({
      id: payload.cycle.id,
      status: 'skipped',
      statusReason: 'returned_before_reminder',
    });
  });

  it('validates visit payloads and rejects cross-tenant services', async () => {
    const service = await createService();
    const bobService = await createService({ name: 'Bob Cut' }, bob.token);

    const missingName = await recordVisit(service.id, { fullName: undefined });
    expect(missingName.response.status).toBe(400);

    const spacedPhone = await recordVisit(service.id, { phone: '+216 22 123 456' });
    expect(spacedPhone.response.status).toBe(400);

    const blankRequest = await recordVisit(service.id, { requestId: '   ' });
    expect(blankRequest.response.status).toBe(400);

    const futureVisit = await recordVisit(service.id, {
      visitedAt: '2026-03-10T10:15:00.000Z',
    });
    expect(futureVisit.response.status).toBe(400);

    const noTimezone = await recordVisit(service.id, {
      visitedAt: '2026-03-10T10:00:00',
    });
    expect(noTimezone.response.status).toBe(400);

    const negativeAmount = await recordVisit(service.id, { amountMillimes: -1 });
    expect(negativeAmount.response.status).toBe(400);

    const unknownService = await recordVisit(crypto.randomUUID());
    expect(unknownService.response.status).toBe(404);

    const otherTenant = await recordVisit(bobService.id, {}, alice.token);
    expect(otherTenant.response.status).toBe(404);

    // Slight clock skew inside the future tolerance is accepted.
    const skewed = await recordVisit(service.id, {
      phone: '23123456',
      fullName: 'Sami',
      visitedAt: '2026-03-10T10:09:00.000Z',
    });
    expect(skewed.response.status).toBe(201);

    const list = await api('/visits?limit=10');
    expect(list.status).toBe(200);
    expect((await readBody(list)).visits).toHaveLength(1);
    const bobList = await api('/visits', 'GET', undefined, bob.token);
    expect((await readBody(bobList)).visits).toHaveLength(0);
    expect((await api('/visits?limit=0')).status).toBe(400);
  });

  it('computes the local date in the tenant timezone for late-night visits', async () => {
    await api('/bootstrap');
    await api('/settings', 'PUT', { timezone: 'Europe/Paris' });
    const service = await createService({ cycleDays: 21, reminderLeadDays: 5 });

    const visit = await recordVisit(service.id, {
      visitedAt: '2026-03-09T23:30:00.000Z',
    });
    expect(visit.response.status).toBe(201);
    expect(visit.payload.visit.localDate).toBe('2026-03-10');
    expect(visit.payload.visit.timezone).toBe('Europe/Paris');
    expect(visit.payload.cycle.dueDate).toBe('2026-03-31');
    expect(visit.payload.cycle.remindFromDate).toBe('2026-03-26');
  });

  it('accepts date-only Quick Log input and anchors backdated visits in the tenant timezone', async () => {
    await api('/bootstrap');
    await api('/settings', 'PUT', { timezone: 'Europe/Paris' });
    const service = await createService({ cycleDays: 21, reminderLeadDays: 5 });

    const today = await recordVisit(service.id, { visitedAt: '2026-03-10' });
    expect(today.response.status).toBe(201);
    expect(today.payload.visit.localDate).toBe('2026-03-10');

    const backdated = await recordVisit(service.id, {
      phone: '23123456',
      fullName: 'Sami',
      visitedAt: '2026-03-01',
    });
    expect(backdated.response.status).toBe(201);
    expect(backdated.payload.visit.localDate).toBe('2026-03-01');
    expect(backdated.payload.cycle.dueDate).toBe('2026-03-22');

    const futureDate = await recordVisit(service.id, { visitedAt: '2026-03-11' });
    expect(futureDate.response.status).toBe(400);
  });
});

describe('retention manual queue flow and same-service conversion', () => {
  it('opens and confirms a manual WhatsApp reminder, then converts a same-service return', async () => {
    const service = await createService({
      name: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 80000,
    });
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });

    const initial = await recordVisit(service.id, {
      requestId: 'req-manual-0',
      phone: '22123456',
      fullName: 'Amira',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(initial.response.status).toBe(201);
    const cycleId = initial.payload.cycle.id;
    const customerId = initial.payload.customer.id;

    const queue = await api('/queue?view=open');
    expect(queue.status).toBe(200);
    expectNoStore(queue);
    const queueBody = await readBody(queue);
    expect(queueBody.today).toBe('2026-03-10');
    expect(queueBody.total).toBe(1);
    expect(queueBody.rows).toHaveLength(1);
    const row = queueBody.rows[0];
    expect(row).toMatchObject({
      id: cycleId,
      customerId,
      customerName: 'Amira',
      phone: '+21622123456',
      locale: 'fr',
      serviceId: service.id,
      serviceName: 'Gel Nails',
      localDate: '2026-02-17',
      amountMillimes: 80000,
      effectiveAmountMillimes: 80000,
      dueDate: '2026-03-10',
      remindFromDate: '2026-03-05',
      sendByDate: '2026-03-24',
      status: 'pending',
      statusReason: null,
      dueState: 'due',
      doNotContact: false,
      manualOpened: false,
      manualConfirmedAt: null,
      canOpenManual: true,
      canConfirmManual: false,
      canSkip: true,
      blocker: null,
    });
    expect(row.manualMessage).toContain('Bonjour Amira');
    expect(row.manualMessage).toContain('Gel Nails');
    expect(row.manualMessage).toContain('Alice Beauty');
    expect(row.manualMessage).toContain('2026-03-10');
    expect(row.waUrl).toBe(
      `https://wa.me/21622123456?text=${encodeURIComponent(row.manualMessage)}`,
    );

    // Opening the manual link records an idempotent manual_opened log.
    const linkResponse = await api(`/cycles/${cycleId}/manual-link`, 'POST', { locale: 'en' });
    expect(linkResponse.status).toBe(200);
    const link = await readBody(linkResponse);
    const expectedEn =
      'Hello Amira, your Gel Nails at Alice Beauty is due on 2026-03-10. Reply to this message to book your appointment. Thank you!';
    expect(link).toMatchObject({
      locale: 'en',
      body: expectedEn,
      openedAt: FIXED_NOW,
    });
    expect(link.logId).toBeTruthy();
    expect(link.url).toBe(`https://wa.me/21622123456?text=${encodeURIComponent(expectedEn)}`);

    const logRow = db.query<{
      status: string;
      idempotency_key: string;
      message_hash: string;
      locale: string;
      kind: string;
      channel: string;
    }>(`SELECT * FROM retention_logs WHERE id = ?`, link.logId)[0];
    expect(logRow.status).toBe('manual_opened');
    expect(logRow.idempotency_key).toBe(
      `retention:${alice.businessId}:${cycleId}:manual_whatsapp:reminder`,
    );
    expect(logRow.message_hash).toBe(await sha256Hex(expectedEn));
    expect(logRow.locale).toBe('en');
    expect(logRow.kind).toBe('reminder');
    expect(logRow.channel).toBe('manual_whatsapp');

    const queueAwaiting = await api('/queue?view=open');
    const awaitingRow = (await readBody(queueAwaiting)).rows[0];
    expect(awaitingRow).toMatchObject({
      manualOpened: true,
      canConfirmManual: true,
      blocker: 'manual_awaiting_confirmation',
    });
    // The queue preview follows the customer's preferred locale (fr), while the
    // manual-link response above honoured the explicitly requested locale (en).
    expect(awaitingRow.manualMessage).toContain('Bonjour Amira');
    expect(awaitingRow.waUrl).toBeTruthy();

    const kpiAwaiting = await api('/kpis');
    expect((await readBody(kpiAwaiting)).kpis.manualAwaitingConfirmation).toBe(1);

    const logs = await api(`/cycles/${cycleId}/logs`);
    expect(logs.status).toBe(200);
    const logsBody = await readBody(logs);
    expect(logsBody.logs).toHaveLength(1);
    expect(logsBody.logs[0]).toMatchObject({
      id: link.logId,
      cycleId,
      channel: 'manual_whatsapp',
      kind: 'reminder',
      provider: 'manual',
      status: 'manual_opened',
      locale: 'en',
      templateVersion: 1,
      errorCode: null,
      deliveredAt: null,
      failedAt: null,
    });

    // Reopening before confirmation reuses the same log row.
    const reopened = await api(`/cycles/${cycleId}/manual-link`, 'POST', { locale: 'fr' });
    expect(reopened.status).toBe(200);
    const reopenedBody = await readBody(reopened);
    expect(reopenedBody.logId).toBe(link.logId);
    expect(reopenedBody.locale).toBe('fr');
    expect(
      db.query<{ count: number }>(
        `SELECT COUNT(*) AS count FROM retention_logs WHERE cycle_id = ?`,
        cycleId,
      )[0].count,
    ).toBe(1);

    // Confirming a log from another cycle (or a random id) fails cleanly.
    const wrongConfirm = await api(`/cycles/${cycleId}/manual-confirm`, 'POST', {
      logId: crypto.randomUUID(),
    });
    expect(wrongConfirm.status).toBe(404);

    const confirmResponse = await api(`/cycles/${cycleId}/manual-confirm`, 'POST', {
      logId: link.logId,
    });
    expect(confirmResponse.status).toBe(200);
    const sentCycle = (await readBody(confirmResponse)).cycle;
    expect(sentCycle).toMatchObject({
      id: cycleId,
      status: 'sent',
      statusReason: null,
      contactedChannel: 'manual_whatsapp',
      firstSentAt: FIXED_NOW,
      attributionExpiresOn: '2026-04-09',
    });

    // Confirming again is idempotent.
    const confirmAgain = await api(`/cycles/${cycleId}/manual-confirm`, 'POST', {
      logId: link.logId,
    });
    expect(confirmAgain.status).toBe(200);
    expect((await readBody(confirmAgain)).cycle.id).toBe(cycleId);

    const confirmLog = db.query<{ status: string; confirmed_at: string; sent_at: string }>(
      `SELECT status, confirmed_at, sent_at FROM retention_logs WHERE id = ?`,
      link.logId,
    )[0];
    expect(confirmLog).toEqual({
      status: 'manual_confirmed',
      confirmed_at: FIXED_NOW,
      sent_at: FIXED_NOW,
    });
    const customerAfterConfirm = db.query<{ next_contact_after: string }>(
      `SELECT next_contact_after FROM retention_customers WHERE id = ?`,
      customerId,
    )[0];
    expect(customerAfterConfirm.next_contact_after).toBe('2026-03-24T10:00:00.000Z');

    // A return visit for the same service converts the sent cycle.
    const returned = await recordVisit(service.id, {
      requestId: 'req-manual-1',
      phone: '22123456',
      fullName: 'Another Name',
      visitedAt: '2026-03-10T09:30:00.000Z',
      amountMillimes: 90000,
    });
    expect(returned.response.status).toBe(201);
    const returnedBody = returned.payload;
    expect(returnedBody.attribution).toEqual({
      cycleId,
      conversionType: 'same_service',
      recoveredAmountMillimes: 90000,
    });
    expect(returnedBody.closedCycles).toHaveLength(1);
    expect(returnedBody.closedCycles[0]).toMatchObject({
      id: cycleId,
      status: 'converted',
      statusReason: null,
      conversionType: 'same_service',
      recoveredAmountMillimes: 90000,
    });
    expect(returnedBody.cycle).toMatchObject({
      status: 'pending',
      dueDate: '2026-03-31',
    });
    expect(returnedBody.customer.fullName).toBe('Amira');
    expect(returnedBody.customer.nextContactAfter).toBe('2026-03-24T10:00:00.000Z');

    const convertedRow = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleId)[0];
    expect(convertedRow).toMatchObject({
      status: 'converted',
      conversion_type: 'same_service',
      converted_visit_id: returnedBody.visit.id,
      converted_at: FIXED_NOW,
      recovered_amount_millimes: 90000,
      conversion_reversed_at: null,
    });

    // Patching the converted visit updates the recovered amount.
    const patched = await api(`/visits/${returnedBody.visit.id}`, 'PATCH', {
      amountMillimes: 80000,
      refundedMillimes: 10000,
      reason: 'partial refund',
    });
    expect(patched.status).toBe(200);
    const patchedBody = await readBody(patched);
    expect(patchedBody.visit).toMatchObject({
      amountMillimes: 80000,
      refundedMillimes: 10000,
      effectiveAmountMillimes: 70000,
    });
    expect(patchedBody.recoveredAdjustment).toEqual({
      cycleId,
      previousRecoveredAmountMillimes: 90000,
      recoveredAmountMillimes: 70000,
    });
    expect(
      db.query<{ recovered_amount_millimes: number }>(
        `SELECT recovered_amount_millimes FROM retention_cycles WHERE id = ?`,
        cycleId,
      )[0].recovered_amount_millimes,
    ).toBe(70000);

    expect(
      (await api(`/visits/${returnedBody.visit.id}`, 'PATCH', { refundedMillimes: 90000 })).status,
    ).toBe(400);
    expect(
      (await api(`/visits/${returnedBody.visit.id}`, 'PATCH', { amountMillimes: 5000 })).status,
    ).toBe(400);
    expect((await api(`/visits/${returnedBody.visit.id}`, 'PATCH', { reason: 'only reason' })).status).toBe(
      400,
    );

    const afterPatchKpi = await api('/kpis?from=2026-03-10&to=2026-03-10');
    const kpisPatched = (await readBody(afterPatchKpi)).kpis;
    expect(kpisPatched.recoveredRevenueMillimes).toBe(70000);
    expect(kpisPatched.clientsWonBack).toBe(1);

    // Voiding the converting visit reverses the conversion and cancels its source cycle.
    const voided = await api(`/visits/${returnedBody.visit.id}`, 'DELETE', {
      reason: 'logged by mistake',
    });
    expect(voided.status).toBe(200);
    const voidedBody = await readBody(voided);
    expect(voidedBody.visit.status).toBe('voided');

    const reversedCycle = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleId)[0];
    expect(reversedCycle).toMatchObject({
      status: 'converted',
      recovered_amount_millimes: 0,
      conversion_reversed_at: FIXED_NOW,
    });
    const sourceCycle = db.query<any>(
      `SELECT * FROM retention_cycles WHERE id = ?`,
      returnedBody.cycle.id,
    )[0];
    expect(sourceCycle).toMatchObject({
      status: 'cancelled',
      status_reason: 'visit_voided',
    });

    const afterVoidKpi = await api('/kpis?from=2026-03-10&to=2026-03-10');
    const afterVoidBody = await readBody(afterVoidKpi);
    expect(afterVoidBody.kpis.recoveredRevenueMillimes).toBe(0);
    expect(afterVoidBody.kpis.clientsWonBack).toBe(0);

    expect(
      (await api(`/visits/${returnedBody.visit.id}`, 'PATCH', { amountMillimes: 1000 })).status,
    ).toBe(409);
    expect(
      (await api(`/visits/${returnedBody.visit.id}`, 'DELETE', { reason: 'again' })).status,
    ).toBe(409);
    expect((await api(`/visits/${crypto.randomUUID()}`, 'PATCH', { amountMillimes: 1 })).status).toBe(
      404,
    );
    expect(
      (
        await api(`/visits/${crypto.randomUUID()}`, 'DELETE', { reason: 'missing' })
      ).status,
    ).toBe(404);

    const auditActions = db
      .query<{ action: string; metadata: string }>(
        `SELECT action, metadata FROM audit_logs WHERE business_id = ? AND action LIKE 'retention.%'`,
        alice.businessId,
      )
      .map((entry) => entry.action);
    expect(auditActions).toContain('retention.visit.updated');
    expect(auditActions).toContain('retention.visit.voided');
    expect(auditActions).toContain('retention.manual_link.opened');
    expect(auditActions).toContain('retention.cycle.manual_confirmed');

    const auditMetadata = db
      .query<{ metadata: string }>(
        `SELECT metadata FROM audit_logs WHERE business_id = ?`,
        alice.businessId,
      )
      .map((entry) => entry.metadata ?? '')
      .join('\n');
    expect(auditMetadata).not.toContain('22123456');
    expect(auditMetadata).not.toContain('Reply to this message');
  });
});

describe('retention return handling, blockers, skip and expiry', () => {
  it('skips a pending cycle when the client returns before the reminder', async () => {
    const service = await createService({ cycleDays: 21, reminderLeadDays: 5 });
    const first = await recordVisit(service.id, {
      phone: '22123456',
      fullName: 'Amira',
      visitedAt: '2026-03-10T08:00:00.000Z',
    });
    expect(first.response.status).toBe(201);
    const second = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:00:00.000Z',
    });
    expect(second.response.status).toBe(201);
    expect(second.payload.attribution).toBeNull();
    expect(second.payload.closedCycles).toEqual([
      {
        id: first.payload.cycle.id,
        status: 'skipped',
        statusReason: 'returned_before_reminder',
        conversionType: null,
        recoveredAmountMillimes: 0,
      },
    ]);
    expect(second.payload.cycle.status).toBe('pending');
  });

  it('skips a sent cycle with return_after_window when attribution expired', async () => {
    const service = await createService();
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });
    const first = await recordVisit(service.id, {
      phone: '22123456',
      fullName: 'Amira',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    await manualSend(first.payload.cycle.id);
    db.prepare(`UPDATE retention_cycles SET attribution_expires_on = '2026-03-09' WHERE id = ?`)
      .bind(first.payload.cycle.id)
      .run();

    const second = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:00:00.000Z',
    });
    expect(second.response.status).toBe(201);
    expect(second.payload.attribution).toBeNull();
    expect(second.payload.closedCycles).toEqual([
      {
        id: first.payload.cycle.id,
        status: 'skipped',
        statusReason: 'return_after_window',
        conversionType: null,
        recoveredAmountMillimes: 0,
      },
    ]);
    const oldCycle = db.query<any>(
      `SELECT * FROM retention_cycles WHERE id = ?`,
      first.payload.cycle.id,
    )[0];
    expect(oldCycle).toMatchObject({
      status: 'skipped',
      status_reason: 'return_after_window',
      converted_visit_id: null,
      converted_at: null,
    });
  });

  it('reports cooldown and expires cycles according to settings', async () => {
    const service = await createService({ cycleDays: 21, reminderLeadDays: 5 });
    const recentService = await createService({ name: 'Recent Visit', cycleDays: 30, reminderLeadDays: 5 });
    const visit = await recordVisit(service.id, {
      phone: '22123456',
      fullName: 'Amira',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const customerId = visit.payload.customer.id;
    const cycleId = visit.payload.cycle.id;

    // Default post-visit quiet days (7) from a fresh visit put the customer in
    // cooldown. The cooldown blocks manual contact server-side, not only in the UI.
    const recentVisit = await recordVisit(recentService.id, {
      phone: '22123456',
      visitedAt: '2026-03-09T10:00:00.000Z',
    });
    expect(recentVisit.response.status).toBe(201);
    let queueRow = (await readBody(await api('/queue?view=open'))).rows.find(
      (row: any) => row.id === cycleId,
    );
    expect(queueRow).toMatchObject({
      id: cycleId,
      status: 'pending',
      dueState: 'due',
      blocker: 'cooldown',
      canOpenManual: false,
      doNotContact: false,
      manualMessage: null,
      waUrl: null,
    });
    expect(
      (await api(`/cycles/${cycleId}/manual-link`, 'POST', {})).status,
    ).toBe(409);

    db.prepare(`UPDATE retention_customers SET next_contact_after = '2026-03-01T00:00:00.000Z' WHERE id = ?`)
      .bind(customerId)
      .run();
    queueRow = (await readBody(await api('/queue?view=open'))).rows.find(
      (row: any) => row.id === cycleId,
    );
    expect(queueRow.blocker).toBeNull();
    expect(queueRow.canOpenManual).toBe(true);
    expect(queueRow.manualMessage).not.toBeNull();

    const skipped = await api(`/cycles/${cycleId}/skip`, 'POST');
    expect(skipped.status).toBe(200);
    expect((await readBody(skipped)).cycle).toMatchObject({
      id: cycleId,
      status: 'skipped',
      statusReason: 'manual_skip',
    });
    expect((await api(`/cycles/${cycleId}/skip`, 'POST', { reason: 'again' })).status).toBe(409);

    const secondVisit = await recordVisit(service.id, {
      phone: '23123456',
      fullName: 'Sami',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    const skipWithReason = await api(
      `/cycles/${secondVisit.payload.cycle.id}/skip`,
      'POST',
      { reason: 'client asked to wait' },
    );
    expect(skipWithReason.status).toBe(200);
    expect((await readBody(skipWithReason)).cycle.statusReason).toBe('client asked to wait');

    // Expiry: no overdue grace means send_by == due date.
    await api('/settings', 'PUT', { overdueGraceDays: 0, postVisitQuietDays: 0 });
    const thirdVisit = await recordVisit(service.id, {
      phone: '24123456',
      fullName: 'Nour',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(thirdVisit.response.status).toBe(201);
    expect(thirdVisit.payload.cycle.sendByDate).toBe('2026-03-10');

    const notYetExpired = (await readBody(await api('/queue?view=open'))).rows.find(
      (row: any) => row.id === thirdVisit.payload.cycle.id,
    );
    expect(notYetExpired.dueState).toBe('due');

    vi.setSystemTime(new Date('2026-03-11T10:00:00.000Z'));
    const expiredRow = (await readBody(await api('/queue?view=open'))).rows.find(
      (row: any) => row.id === thirdVisit.payload.cycle.id,
    );
    expect(expiredRow).toMatchObject({
      dueState: 'expired',
      blocker: 'expired',
      canOpenManual: false,
      manualMessage: null,
      waUrl: null,
    });
    const blockedLink = await api(
      `/cycles/${thirdVisit.payload.cycle.id}/manual-link`,
      'POST',
      {},
    );
    expect(blockedLink.status).toBe(409);
  });
});

describe('retention cross-service attribution', () => {
  it('attributes a return to another service, respects expiry, and leaves unrelated pending cycles untouched', async () => {
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });
    const serviceC = await createService({ name: 'Haircut', cycleDays: 30, reminderLeadDays: 5, defaultPriceMillimes: 40000 });
    const serviceA = await createService({ name: 'Gel Nails', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 80000 });
    // Short cycles make today's visits immediately contactable in this scenario.
    const serviceB = await createService({ name: 'Facial', cycleDays: 1, reminderLeadDays: 1, defaultPriceMillimes: 120000 });
    const serviceD = await createService({ name: 'Pedicure', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 30000 });
    const serviceE = await createService({ name: 'Massage', cycleDays: 1, reminderLeadDays: 1, defaultPriceMillimes: 30000 });

    // Customer exists with a pending cycle for Haircut.
    const visitC = await recordVisit(serviceC.id, {
      phone: '22123456',
      fullName: 'Amira',
      visitedAt: '2026-03-10T08:00:00.000Z',
    });
    expect(visitC.response.status).toBe(201);
    const pendingC = visitC.payload.cycle.id;

    // Another visit creates a pending cycle for Gel Nails.
    const visitA = await recordVisit(serviceA.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(visitA.response.status).toBe(201);
    const cycleA = visitA.payload.cycle.id;
    expect(visitA.payload.closedCycles).toEqual([]);
    expect(
      db.query<{ status: string }>(`SELECT status FROM retention_cycles WHERE id = ?`, pendingC)[0]
        .status,
    ).toBe('pending');

    await manualSend(cycleA);

    // A visit for Facial converts the sent Gel Nails cycle cross-service.
    const visitB = await recordVisit(serviceB.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:00:00.000Z',
      amountMillimes: 100000,
    });
    expect(visitB.response.status).toBe(201);
    expect(visitB.payload.attribution).toEqual({
      cycleId: cycleA,
      conversionType: 'cross_service',
      recoveredAmountMillimes: 100000,
    });
    expect(visitB.payload.closedCycles).toHaveLength(1);
    expect(visitB.payload.closedCycles[0]).toMatchObject({
      id: cycleA,
      status: 'converted',
      conversionType: 'cross_service',
      recoveredAmountMillimes: 100000,
    });
    const convertedA = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleA)[0];
    expect(convertedA).toMatchObject({
      status: 'converted',
      conversion_type: 'cross_service',
      recovered_amount_millimes: 100000,
      converted_visit_id: visitB.payload.visit.id,
    });
    const untouchedC = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, pendingC)[0];
    expect(untouchedC.status).toBe('pending');

    // An expired sent cycle is not attributed.
    const visitD = await recordVisit(serviceD.id, {
      phone: '22123456',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    expect(visitD.response.status).toBe(201);
    const cycleD = visitD.payload.cycle.id;
    clearCooldowns();
    await manualSend(cycleD);
    db.prepare(`UPDATE retention_cycles SET attribution_expires_on = '2026-03-09' WHERE id = ?`)
      .bind(cycleD)
      .run();

    const visitE = await recordVisit(serviceE.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:10:00.000Z',
    });
    expect(visitE.response.status).toBe(201);
    expect(visitE.payload.attribution).toBeNull();
    const stillSentD = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleD)[0];
    expect(stillSentD.status).toBe('sent');
    expect(stillSentD.converted_visit_id).toBeNull();

    // Same-service conversion takes precedence and leaves other sent cycles alone.
    clearCooldowns();
    await manualSend(visitE.payload.cycle.id);
    clearCooldowns();
    await manualSend(visitB.payload.cycle.id);
    const visitB2 = await recordVisit(serviceB.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:20:00.000Z',
    });
    expect(visitB2.response.status).toBe(201);
    expect(visitB2.payload.attribution).toEqual({
      cycleId: visitB.payload.cycle.id,
      conversionType: 'same_service',
      recoveredAmountMillimes: 120000,
    });
    const otherSent = db.query<any>(
      `SELECT * FROM retention_cycles WHERE id = ?`,
      visitE.payload.cycle.id,
    )[0];
    expect(otherSent.status).toBe('sent');
    expect(otherSent.converted_visit_id).toBeNull();
  });
});

describe('retention customers and opt-out', () => {
  it('supports lookup, search, detail, patch and opt-out suppression', async () => {
    const service = await createService({ name: 'Gel Nails' });
    const service2 = await createService({ name: 'Facial' });
    const visit = await recordVisit(service.id, {
      phone: '22123456',
      fullName: 'Amira Ben Ali',
      visitedAt: '2026-03-10T08:00:00.000Z',
    });
    const customerId = visit.payload.customer.id;
    const cycleId = visit.payload.cycle.id;

    const lookup = await api('/customers/lookup?phone=22123456');
    expect(lookup.status).toBe(200);
    expect((await readBody(lookup)).match).toMatchObject({
      id: customerId,
      fullName: 'Amira Ben Ali',
      phone: '+21622123456',
    });
    const badLookup = await api('/customers/lookup?phone=1234');
    expect(badLookup.status).toBe(200);
    expect((await readBody(badLookup)).match).toBeNull();

    const list = await api('/customers?query=amira');
    expect(list.status).toBe(200);
    const listed = (await readBody(list)).customers;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: customerId, visitCount: 1, lastVisitAt: '2026-03-10T08:00:00.000Z' });

    const wildcardList = await api('/customers?query=%25');
    expect((await readBody(wildcardList)).customers).toHaveLength(0);
    expect((await api('/customers?limit=0')).status).toBe(400);

    const bobLookup = await api('/customers/lookup?phone=22123456', 'GET', undefined, bob.token);
    expect((await readBody(bobLookup)).match).toBeNull();
    expect((await api(`/customers/${customerId}`, 'GET', undefined, bob.token)).status).toBe(404);
    expect((await api(`/customers/${customerId}`, 'PATCH', { fullName: 'Nope' }, bob.token)).status).toBe(404);

    const patched = await api(`/customers/${customerId}`, 'PATCH', {
      fullName: 'Amira B.',
      email: 'amira@example.test',
      preferredLocale: 'en',
    });
    expect(patched.status).toBe(200);
    expect((await readBody(patched)).customer).toMatchObject({
      fullName: 'Amira B.',
      email: 'amira@example.test',
      preferredLocale: 'en',
    });
    expect((await api(`/customers/${customerId}`, 'PATCH', { email: 'not-an-email' })).status).toBe(400);
    expect((await api(`/customers/${customerId}`, 'PATCH', {})).status).toBe(400);
    const cleared = await api(`/customers/${customerId}`, 'PATCH', { email: null });
    expect((await readBody(cleared)).customer.email).toBeNull();

    const detail = await api(`/customers/${customerId}`);
    expect(detail.status).toBe(200);
    const detailBody = await readBody(detail);
    expect(detailBody.customer.id).toBe(customerId);
    expect(detailBody.visits).toHaveLength(1);
    expect(detailBody.cycles).toHaveLength(1);

    const optOut = await api(`/customers/${customerId}/opt-out`, 'POST', {
      scope: 'all',
      source: 'merchant_recorded',
      note: 'asked by phone',
    });
    expect(optOut.status).toBe(200);
    const optOutBody = await readBody(optOut);
    expect(optOutBody.customer).toMatchObject({
      id: customerId,
      doNotContact: true,
      doNotContactAt: FIXED_NOW,
    });
    expect(optOutBody.cancelledCycles).toBe(1);

    const cancelledCycle = db.query<any>(`SELECT * FROM retention_cycles WHERE id = ?`, cycleId)[0];
    expect(cancelledCycle).toMatchObject({
      status: 'cancelled',
      status_reason: 'opted_out',
    });
    const consents = db.query<{ channel: string; status: string; source: string }>(
      `SELECT channel, status, source FROM retention_customer_consents WHERE business_id = ? AND customer_id = ? ORDER BY channel`,
      alice.businessId,
      customerId,
    );
    expect(consents).toEqual([
      { channel: 'email', status: 'revoked', source: 'merchant_recorded' },
      { channel: 'sms', status: 'revoked', source: 'merchant_recorded' },
      { channel: 'whatsapp', status: 'revoked', source: 'merchant_recorded' },
    ]);

    // A new cycle for an opted-out customer is blocked and suppressed.
    const second = await recordVisit(service2.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T09:00:00.000Z',
    });
    expect(second.response.status).toBe(201);
    const dncCycleId = second.payload.cycle.id;
    const queueAll = await api('/queue?view=all');
    const dncRow = (await readBody(queueAll)).rows.find((row: any) => row.id === dncCycleId);
    expect(dncRow).toMatchObject({
      status: 'pending',
      doNotContact: true,
      blocker: 'do_not_contact',
      canOpenManual: false,
      manualMessage: null,
      waUrl: null,
    });
    expect((await api(`/cycles/${dncCycleId}/manual-link`, 'POST', {})).status).toBe(409);
    const optOutAudit = db.query<{ metadata: string }>(
      `SELECT metadata FROM audit_logs WHERE business_id = ? AND action = 'retention.customer.opted_out'`,
      alice.businessId,
    );
    expect(optOutAudit.length).toBe(1);
    expect(optOutAudit[0].metadata).not.toContain('22123456');
  });
});

describe('retention KPIs', () => {
  it('computes dashboard KPIs with cohort rates, window counts and tenant isolation', async () => {
    await api('/settings', 'PUT', { postVisitQuietDays: 0 });
    const gel = await createService({ name: 'Gel Nails', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 80000 });
    const facial = await createService({ name: 'Facial', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 50000 });
    const short = await createService({ name: 'Touch-up', cycleDays: 1, reminderLeadDays: 0, defaultPriceMillimes: 10000 });
    const grace = await createService({ name: 'Pedicure', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 10000 });
    const backdated = '2026-02-17T10:00:00.000Z';

    // Customer 1: converted after same-service return, partially refunded -> 80.000 TND.
    const c1v1 = await recordVisit(gel.id, {
      phone: '20000001',
      fullName: 'Client One',
      visitedAt: backdated,
    });
    await manualSend(c1v1.payload.cycle.id);
    const c1v2 = await recordVisit(gel.id, {
      phone: '20000001',
      visitedAt: '2026-03-10T08:00:00.000Z',
      amountMillimes: 90000,
    });
    expect(c1v2.payload.attribution?.conversionType).toBe('same_service');
    expect(
      (await api(`/visits/${c1v2.payload.visit.id}`, 'PATCH', { refundedMillimes: 10000 })).status,
    ).toBe(200);

    // Customer 2: converted after same-service return -> 50.000 TND.
    const c2v1 = await recordVisit(facial.id, {
      phone: '20000002',
      fullName: 'Client Two',
      visitedAt: backdated,
    });
    await manualSend(c2v1.payload.cycle.id);
    const c2v2 = await recordVisit(facial.id, {
      phone: '20000002',
      visitedAt: '2026-03-10T08:00:00.000Z',
    });
    expect(c2v2.payload.attribution?.conversionType).toBe('same_service');

    // Customer 3: contacted but not converted.
    const c3v1 = await recordVisit(gel.id, {
      phone: '20000003',
      fullName: 'Client Three',
      visitedAt: backdated,
    });
    await manualSend(c3v1.payload.cycle.id);

    // Customer 4: contacted and failed.
    const c4v1 = await recordVisit(facial.id, {
      phone: '20000004',
      fullName: 'Client Four',
      visitedAt: backdated,
    });
    await manualSend(c4v1.payload.cycle.id);
    db.prepare(`UPDATE retention_cycles SET status = 'failed', status_reason = 'provider_failed' WHERE id = ?`)
      .bind(c4v1.payload.cycle.id)
      .run();

    // Customer 5: pending, manual opened awaiting confirmation, due today.
    const c5v = await recordVisit(short.id, {
      phone: '20000005',
      fullName: 'Client Five',
      visitedAt: '2026-03-09T08:00:00.000Z',
    });
    await api(`/cycles/${c5v.payload.cycle.id}/manual-link`, 'POST', {});

    // Customer 6: pending, due within the week.
    await recordVisit(short.id, {
      phone: '20000006',
      fullName: 'Client Six',
      visitedAt: '2026-03-10T08:00:00.000Z',
    });

    // Customer 7: overdue pending.
    await recordVisit(grace.id, {
      phone: '20000007',
      fullName: 'Client Seven',
      visitedAt: '2026-02-16T10:00:00.000Z',
    });

    const response = await api('/kpis');
    expect(response.status).toBe(200);
    expectNoStore(response);
    const payload = await readBody(response);
    expect(payload.success).toBe(true);
    expect(payload.period).toEqual({
      from: '2026-02-09',
      to: '2026-03-10',
      timezone: 'UTC',
    });
    expect(payload.kpis).toEqual({
      recoveredRevenueMillimes: 130000,
      clientsWonBack: 2,
      recoveryRate: { numerator: 2, denominator: 4, value: 0.5 },
      dueThisWeek: 2,
      overdue: 1,
      contacted: 4,
      delivered: 0,
      failed: 1,
      manualAwaitingConfirmation: 1,
    });

    const exactDay = await api('/kpis?from=2026-03-10&to=2026-03-10');
    expect((await readBody(exactDay)).kpis.recoveredRevenueMillimes).toBe(130000);

    const february = await api('/kpis?from=2026-02-01&to=2026-02-28');
    const febKpis = (await readBody(february)).kpis;
    expect(febKpis.recoveredRevenueMillimes).toBe(0);
    expect(febKpis.clientsWonBack).toBe(0);
    expect(febKpis.contacted).toBe(0);
    expect(febKpis.recoveryRate).toEqual({ numerator: 0, denominator: 0, value: 0 });
    // Snapshot counts stay relative to today.
    expect(febKpis.dueThisWeek).toBe(2);
    expect(febKpis.overdue).toBe(1);

    // Another tenant's data does not leak into these KPIs.
    const bobService = await createService(
      { name: 'Bob Cut', cycleDays: 21, reminderLeadDays: 5, defaultPriceMillimes: 999000 },
      bob.token,
    );
    const bobVisit = await recordVisit(
      bobService.id,
      {
        phone: '20000001',
        fullName: 'Bob Client',
        visitedAt: backdated,
      },
      bob.token,
    );
    await manualSend(bobVisit.payload.cycle.id, bob.token);
    const bobReturn = await recordVisit(
      bobService.id,
      {
        phone: '20000001',
        visitedAt: '2026-03-10T08:30:00.000Z',
        amountMillimes: 999000,
      },
      bob.token,
    );
    expect(bobReturn.payload.attribution?.conversionType).toBe('same_service');

    const afterBob = await api('/kpis');
    expect((await readBody(afterBob)).kpis).toEqual(payload.kpis);

    expect((await api('/kpis?from=2026-03-10&to=2026-03-09')).status).toBe(400);
    expect((await api('/kpis?from=2024-01-01&to=2026-01-02')).status).toBe(400);
    expect((await api('/kpis?from=not-a-date')).status).toBe(400);
  });

  it('uses local midnights for KPI period boundaries in Europe/Paris', async () => {
    vi.setSystemTime(new Date('2026-03-10T23:30:00.000Z'));
    const service = await createService({
      name: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 5,
      defaultPriceMillimes: 50000,
    });
    const initial = await recordVisit(service.id, {
      phone: '22123456',
      fullName: 'Amira',
      visitedAt: '2026-02-17T10:00:00.000Z',
    });
    await manualSend(initial.payload.cycle.id);
    const returned = await recordVisit(service.id, {
      phone: '22123456',
      visitedAt: '2026-03-10T23:20:00.000Z',
    });
    expect(returned.response.status).toBe(201);
    expect(returned.payload.attribution?.recoveredAmountMillimes).toBe(50000);

    await api('/settings', 'PUT', { timezone: 'Europe/Paris' });

    // 2026-03-10T23:30Z is already 2026-03-11 00:30 in Paris.
    const parisTenth = await api('/kpis?from=2026-03-10&to=2026-03-10');
    const tenthBody = await readBody(parisTenth);
    expect(tenthBody.period.timezone).toBe('Europe/Paris');
    expect(tenthBody.kpis.recoveredRevenueMillimes).toBe(0);
    expect(tenthBody.kpis.clientsWonBack).toBe(0);

    const parisEleventh = await api('/kpis?from=2026-03-11&to=2026-03-11');
    const eleventhBody = await readBody(parisEleventh);
    expect(eleventhBody.kpis.recoveredRevenueMillimes).toBe(50000);
    expect(eleventhBody.kpis.clientsWonBack).toBe(1);

    const defaultRange = await api('/kpis');
    const defaultBody = await readBody(defaultRange);
    expect(defaultBody.period.to).toBe('2026-03-11');
    expect(defaultBody.kpis.recoveredRevenueMillimes).toBe(50000);
  });
});
