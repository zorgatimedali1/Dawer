import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';
import { handleLoyaltyRoute } from '../features/loyalty';
import { handleLoyaltyPublicRoute } from '../features/loyalty/handlers/public';
import { handlePublicCampaignRoute } from '../routes/public';
import { handleWebhookRoute } from '../routes/webhooks';
import { runLoyaltyNotifications } from '../features/loyalty/automation/outbox';
import { reconcileLoyalty } from '../features/loyalty/automation/reconcile';
import { sha256Hex } from '../lib/crypto';
import { jsonRequest, seedMerchant, type SeededMerchant } from './helpers/fixtures';
import { createTestEnv, type TestDatabase, type TestEnv } from './helpers/d1';

const FIXED_NOW = '2026-03-10T10:00:00.000Z';

let testEnv: TestEnv;
let db: TestDatabase;
let env: Env;
let alice: SeededMerchant;
let bob: SeededMerchant;
let staff: SeededMerchant;
let manager: SeededMerchant;

type SmsRecord = { phone: string; text: string; code: string | null };
let smsLog: SmsRecord[] = [];
let defaultFetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function readBody(response: Response): Promise<any> {
  return (await response.json()) as any;
}

function expectNoStore(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('no-store');
}

async function api(
  path: string,
  method = 'GET',
  payload?: unknown,
  token: string = alice.token,
): Promise<Response> {
  return handleLoyaltyRoute(jsonRequest(`/api/loyalty${path}`, method, payload, token), env);
}

type PublicApiOptions = { device?: string; ip?: string };

async function publicApi(
  code: string,
  action: string | null,
  method = 'GET',
  payload?: unknown,
  query = '',
  options: PublicApiOptions = {},
): Promise<Response> {
  const suffix = action ? `/${action}` : '';
  const headers: Record<string, string> = {};
  if (payload !== undefined) headers['content-type'] = 'application/json';
  if (options.device) headers['x-loyalty-device'] = options.device;
  if (options.ip) headers['cf-connecting-ip'] = options.ip;
  const request = new Request(`https://example.test/api/public/loyalty/${code}${suffix}${query}`, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  return handleLoyaltyPublicRoute(request, env);
}

async function addMember(role: 'STAFF' | 'MANAGER'): Promise<SeededMerchant> {
  const member = await seedMerchant(db, {
    email: `${role.toLowerCase()}-${crypto.randomUUID()}@example.test`,
    withBusiness: false,
  });
  db.prepare(
    `INSERT INTO business_members (id, business_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), alice.businessId, member.userId, role, new Date().toISOString())
    .run();
  return member;
}

async function addStaff(): Promise<SeededMerchant> {
  return addMember('STAFF');
}

function lastSmsCode(phone?: string): string {
  const entries = [...smsLog].reverse();
  const entry = phone ? entries.find((item) => item.phone === phone) ?? entries[0] : entries[0];
  if (!entry?.code) throw new Error('No SMS verification code was sent.');
  return entry.code;
}

async function setProgram(overrides: Record<string, unknown> = {}): Promise<any> {
  const response = await api('/program', 'PUT', {
    name: 'Carte Café',
    targetStamps: 3,
    creditLimit: 10,
    creditPeriod: 'day',
    rewardTitle: 'Un café offert',
    rewardDescription: 'Un café gratuit à la prochaine visite.',
    rewardExpiryDays: 30,
    redemptionTtlMinutes: 10,
    ...overrides,
  });
  expect(response.status).toBe(200);
  expectNoStore(response);
  return (await readBody(response)).program;
}

async function createQr(payload: Record<string, unknown> = {}): Promise<any> {
  const response = await api('/qr', 'POST', {
    label: 'Comptoir',
    location: 'Entrée',
    ...payload,
  });
  expect(response.status).toBe(201);
  return (await readBody(response)).qr;
}

async function join(
  code: string,
  payload: Record<string, unknown> = {},
  options: PublicApiOptions = {},
): Promise<{ response: Response; body: any }> {
  const withTurnstile =
    'turnstileToken' in payload ? payload : { ...payload, turnstileToken: 'join-ok' };
  const response = await publicApi(
    code,
    'join',
    'POST',
    {
      firstName: 'Amira Ben Ali',
      phone: '22123456',
      acceptTerms: true,
      ...withTurnstile,
    },
    '',
    options,
  );
  return { response, body: response.status < 400 ? await readBody(response) : null };
}

async function verifyJoin(
  code: string,
  challengeId: string,
  otpCode: string,
  options: PublicApiOptions = {},
): Promise<Response> {
  return publicApi(code, 'join/verify', 'POST', { challengeId, code: otpCode }, '', options);
}

async function joinOk(
  code: string,
  payload: Record<string, unknown> = {},
  options: PublicApiOptions = {},
): Promise<any> {
  const { response, body } = await join(code, payload, options);
  expect(response.status, JSON.stringify(body)).toBe(201);
  expectNoStore(response);
  return body;
}

async function credit(
  code: string,
  token: string,
  payload: Record<string, unknown> = {},
): Promise<{ response: Response; body: any; error: any }> {
  // Mirror the real public page: the QR page is opened (config GET) before the
  // customer can claim a stamp, starting the short-lived on-site scan window.
  await publicApi(code, null, 'GET');
  const withTurnstile =
    'turnstileToken' in payload ? payload : { ...payload, turnstileToken: 'credit-ok' };
  const response = await publicApi(code, 'credit', 'POST', { token, ...withTurnstile });
  const body = await readBody(response);
  return { response, body, error: body?.details };
}

async function setupPublic(programOverrides: Record<string, unknown> = {}) {
  const program = await setProgram(programOverrides);
  const qr = await createQr();
  return { program, qr, code: qr.publicCode as string };
}

async function joinAndCredit(
  code: string,
  stamps: number,
  joinPayload: Record<string, unknown> = {},
): Promise<{ token: string; cardId: string; cards: any[] }> {
  const joined = await joinOk(code, joinPayload);
  let token = joined.token as string;
  let card = joined.card;
  const cards = [card];
  for (let i = 0; i < stamps; i += 1) {
    const result = await credit(code, token, { requestId: `req-${i}-${crypto.randomUUID().slice(0, 8)}` });
    expect(result.response.status, JSON.stringify(result.body)).toBe(200);
    card = result.body.card;
    cards.push(card);
  }
  return { token, cardId: card.id, cards };
}

beforeEach(async () => {
  testEnv = createTestEnv();
  db = testEnv.DB;
  env = testEnv as unknown as Env;
  env.TURNSTILE_SECRET_KEY = 'turnstile-secret.test';
  env.SMS_GATEWAY_URL = 'https://sms-gateway.test';
  env.SMS_GATEWAY_USER = 'sms-user';
  env.SMS_GATEWAY_PASSWORD = 'sms-pass';
  smsLog = [];
  defaultFetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('challenges.cloudflare.com/turnstile/v0/siteverify')) {
      const params = new URLSearchParams(String(init?.body ?? ''));
      const token = params.get('response') ?? '';
      if (token === 'bad-token') return jsonResponse({ success: false });
      const action = token.startsWith('credit') ? 'loyalty_credit' : 'loyalty_join';
      return jsonResponse({ success: true, action });
    }
    if (url.startsWith('https://sms-gateway.test/message')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        textMessage?: { text?: string };
        phoneNumbers?: string[];
      };
      const text = body.textMessage?.text ?? '';
      const match = /\b(\d{6})\b/.exec(text);
      smsLog.push({
        phone: body.phoneNumbers?.[0] ?? '',
        text,
        code: match?.[1] ?? null,
      });
      return jsonResponse({ id: `sms-${smsLog.length}` });
    }
    return jsonResponse({ success: false }, 404);
  });
  vi.stubGlobal('fetch', defaultFetchMock);
  alice = await seedMerchant(db, { businessName: 'Alice Beauty' });
  bob = await seedMerchant(db, { businessName: 'Bob Shop' });
  staff = await addStaff();
  manager = await addMember('MANAGER');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  db.close();
});

describe('loyalty authenticated routing, auth and program configuration', () => {
  it('requires authentication, isolates tenants and returns no-store on admin routes', async () => {
    const anonymous = await handleLoyaltyRoute(
      jsonRequest('/api/loyalty/program', 'GET'),
      env,
    );
    expect(anonymous.status).toBe(401);
    expectNoStore(anonymous);

    const forbidden = await api('/program', 'GET', undefined, staff.token);
    expect(forbidden.status).toBe(200);
    expect((await readBody(forbidden)).permissions).toEqual({
      canManage: false,
      canAdjustCards: false,
    });
    expectNoStore(forbidden);

    const managerView = await api('/program', 'GET', undefined, manager.token);
    expect(managerView.status).toBe(200);
    expect((await readBody(managerView)).permissions).toEqual({
      canManage: false,
      canAdjustCards: true,
    });

    const unknown = await api('/nope');
    expect(unknown.status).toBe(404);
    expectNoStore(unknown);

    const methodNotAllowed = await api('/program', 'PATCH', {});
    expect(methodNotAllowed.status).toBe(405);
    expect(methodNotAllowed.headers.get('allow')).toBe('GET, PUT');
    expectNoStore(methodNotAllowed);

    // Cross-tenant reads/writes never see Bob's data from Alice's token.
    const aliceQr = await createQr();
    const crossPatch = await api(`/qr/${aliceQr.id}`, 'PATCH', { label: 'Hacked' }, bob.token);
    expect(crossPatch.status).toBe(404);
    const crossDelete = await api(`/qr/${aliceQr.id}`, 'DELETE', undefined, bob.token);
    expect(crossDelete.status).toBe(404);
    const crossCards = await api('/cards', 'GET', undefined, bob.token);
    expect(crossCards.status).toBe(200);
    expect((await readBody(crossCards)).cards).toEqual([]);
  });

  it('provisions a default active program and exposes read-only design assets', async () => {
    const response = await api('/program');
    expect(response.status).toBe(200);
    const payload = await readBody(response);
    expect(payload.permissions).toEqual({ canManage: true, canAdjustCards: true });
    expect(payload.business).toEqual({
      name: 'Alice Beauty',
      logo: null,
      timezone: 'UTC',
    });
    expect(payload.program).toMatchObject({
      exists: true,
      mode: 'stamps',
      targetStamps: 8,
      welcomeStamp: false,
      creditLimit: 1,
      creditPeriod: 'day',
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 10,
      themeKey: 'classic',
      active: true,
    });
    expect(payload.program.name).toContain('Alice Beauty');

    // Idempotent on repeated loads.
    const second = await readBody(await api('/program'));
    expect(second.program.updatedAt).toBe(payload.program.updatedAt);
    const programCount = db.query<{ count: number }>(
      'SELECT COUNT(*) AS count FROM loyalty_programs WHERE business_id = ?',
      alice.businessId,
    )[0].count;
    expect(programCount).toBe(1);

    const design = await api('/design');
    expect(design.status).toBe(200);
    const designBody = await readBody(design);
    expect(designBody.themes.map((theme: any) => theme.key)).toEqual([
      'classic',
      'minimal',
      'nature',
      'luxe',
      'tunisian',
    ]);
    expect(designBody.stampIcons).toEqual(['star', 'heart', 'coffee', 'gift', 'flower', 'crown']);
    expect(designBody.posterTemplates.map((item: any) => item.key)).toEqual([
      'counter_standee_a5',
      'table_tent_a5',
      'round_sticker',
      'social_square',
    ]);
    expect(designBody.locales).toEqual(['fr', 'ar-TN', 'en']);
  });

  it('validates and persists program updates with owner-only access and audit', async () => {
    await setProgram({
      name: 'Carte Beauté',
      description: 'Programme fidélité',
      targetStamps: 6,
      welcomeStamp: true,
      creditLimit: 2,
      creditPeriod: 'week',
      rewardTitle: 'Soin offert',
      rewardDescription: null,
      rewardExpiryDays: 15,
      redemptionTtlMinutes: 15,
      themeKey: 'luxe',
      primaryColor: '#123456',
      accentColor: '#ABCDEF',
      stampIcon: 'crown',
      active: true,
    });
    const payload = await readBody(await api('/program'));
    expect(payload.program).toMatchObject({
      exists: true,
      name: 'Carte Beauté',
      description: 'Programme fidélité',
      targetStamps: 6,
      welcomeStamp: true,
      creditLimit: 2,
      creditPeriod: 'week',
      rewardTitle: 'Soin offert',
      rewardDescription: null,
      rewardExpiryDays: 15,
      redemptionTtlMinutes: 15,
      themeKey: 'luxe',
      primaryColor: '#123456',
      accentColor: '#ABCDEF',
      stampIcon: 'crown',
      active: true,
    });

    const invalidPayloads: Array<Record<string, unknown>> = [
      {},
      { targetStamps: 1 },
      { targetStamps: 51 },
      { creditLimit: 0 },
      { creditLimit: 11 },
      { creditPeriod: 'year' },
      { rewardExpiryDays: 0 },
      { rewardExpiryDays: 366 },
      { redemptionTtlMinutes: 4 },
      { redemptionTtlMinutes: 121 },
      { themeKey: 'neon' },
      { stampIcon: 'rocket' },
      { primaryColor: 'red' },
      { accentColor: '#12345' },
      { name: '   ' },
    ];
    for (const invalid of invalidPayloads) {
      const response = await api('/program', 'PUT', invalid);
      expect(response.status, JSON.stringify(invalid)).toBe(400);
      expectNoStore(response);
    }

    const staffPut = await api('/program', 'PUT', { targetStamps: 4 }, staff.token);
    expect(staffPut.status).toBe(403);

    const auditCount = db.query<{ count: number }>(
      `SELECT COUNT(*) AS count FROM audit_logs
       WHERE business_id = ? AND action = 'loyalty.program.updated'`,
      alice.businessId,
    )[0].count;
    expect(auditCount).toBe(1);
  });
});

describe('loyalty QR codes', () => {
  it('creates, lists, patches, deactivates QR codes and rejects staff mutations', async () => {
    await api('/program');
    const created = await createQr({ label: '  Caisse 1  ', location: '' });
    expect(created).toMatchObject({
      label: 'Caisse 1',
      location: null,
      active: true,
      scanCount: 0,
      joinCount: 0,
    });
    expect(created.publicCode).toMatch(/^[A-Z0-9]{10}$/);

    const staffCreate = await api('/qr', 'POST', {}, staff.token);
    expect(staffCreate.status).toBe(403);

    const list = await readBody(await api('/qr'));
    expect(list.qrCodes).toHaveLength(1);
    expect(list.qrCodes[0].id).toBe(created.id);

    const patched = await api(`/qr/${created.id}`, 'PATCH', {
      label: 'Terrasse',
      location: 'Jardin',
      active: false,
    });
    expect(patched.status).toBe(200);
    expect((await readBody(patched)).qr).toMatchObject({
      label: 'Terrasse',
      location: 'Jardin',
      active: false,
    });

    const emptyPatch = await api(`/qr/${created.id}`, 'PATCH', {});
    expect(emptyPatch.status).toBe(400);

    await api(`/qr/${created.id}`, 'PATCH', { active: true });
    const deleted = await api(`/qr/${created.id}`, 'DELETE');
    expect(deleted.status).toBe(200);
    expect((await readBody(deleted)).qr.active).toBe(false);

    const auditActions = db
      .query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE business_id = ? AND action LIKE 'loyalty.qr.%' ORDER BY created_at`,
        alice.businessId,
      )
      .map((row) => row.action);
    expect(auditActions).toEqual([
      'loyalty.qr.created',
      'loyalty.qr.updated',
      'loyalty.qr.updated',
      'loyalty.qr.deactivated',
    ]);
  });

  it('permanently deletes a QR code only after it has been deactivated', async () => {
    await api('/program');
    const created = await createQr({ label: 'Ancien comptoir' });

    const activeDelete = await api(`/qr/${created.id}?permanent=true`, 'DELETE');
    expect(activeDelete.status).toBe(409);
    expect(db.query('SELECT id FROM loyalty_qr_codes WHERE id = ?', created.id)).toHaveLength(1);

    const deactivated = await api(`/qr/${created.id}`, 'DELETE');
    expect(deactivated.status).toBe(200);
    expect((await readBody(deactivated)).qr.active).toBe(false);

    const removed = await api(`/qr/${created.id}?permanent=true`, 'DELETE');
    expect(removed.status).toBe(200);
    expect(await readBody(removed)).toMatchObject({ deleted: true, id: created.id });
    expect(db.query('SELECT id FROM loyalty_qr_codes WHERE id = ?', created.id)).toHaveLength(0);

    const list = await readBody(await api('/qr'));
    expect(list.qrCodes).toHaveLength(0);

    const auditActions = db
      .query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE business_id = ? AND action LIKE 'loyalty.qr.%' ORDER BY created_at`,
        alice.businessId,
      )
      .map((row) => row.action);
    expect(auditActions).toEqual([
      'loyalty.qr.created',
      'loyalty.qr.deactivated',
      'loyalty.qr.deleted',
    ]);
  });

  it('stores, reads and removes an optional poster photo for owners only', async () => {
    const PNG_BASE64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await api('/program');

    const initial = await api('/poster/photo');
    expect(initial.status).toBe(200);
    expect((await readBody(initial)).photo).toBeNull();

    const staffRead = await api('/poster/photo', 'GET', undefined, staff.token);
    expect(staffRead.status).toBe(200);
    const staffWrite = await api(
      '/poster/photo',
      'PUT',
      { mimeType: 'image/png', dataBase64: PNG_BASE64 },
      staff.token,
    );
    expect(staffWrite.status).toBe(403);

    const badMime = await api('/poster/photo', 'PUT', {
      mimeType: 'image/svg+xml',
      dataBase64: PNG_BASE64,
    });
    expect(badMime.status).toBe(400);

    const saved = await api('/poster/photo', 'PUT', {
      mimeType: 'image/png',
      dataBase64: PNG_BASE64,
    });
    expect(saved.status).toBe(200);
    expect((await readBody(saved)).photo).toBe(`data:image/png;base64,${PNG_BASE64}`);

    const stored = db.query<{ mime_type: string; image_data: string }>(
      'SELECT mime_type, image_data FROM loyalty_poster_photos WHERE business_id = ?',
      alice.businessId,
    );
    expect(stored).toEqual([{ mime_type: 'image/png', image_data: PNG_BASE64 }]);

    const loaded = await api('/poster/photo');
    expect((await readBody(loaded)).photo).toBe(`data:image/png;base64,${PNG_BASE64}`);

    const removed = await api('/poster/photo', 'DELETE');
    expect(removed.status).toBe(200);
    expect((await readBody(removed)).photo).toBeNull();
    expect((await readBody(await api('/poster/photo'))).photo).toBeNull();

    const auditActions = db
      .query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE business_id = ? AND action LIKE 'loyalty.poster_photo.%' ORDER BY created_at`,
        alice.businessId,
      )
      .map((row) => row.action);
    expect(auditActions).toEqual([
      'loyalty.poster_photo.updated',
      'loyalty.poster_photo.deleted',
    ]);
  });

  it('stores optional venue geofence settings and rejects incomplete or out-of-range coordinates', async () => {
    await api('/program');
    const venue = await createQr({ latitude: 36.8065, longitude: 10.1815, radiusM: 250 });
    expect(venue).toMatchObject({ latitude: 36.8065, longitude: 10.1815, radiusM: 250 });

    const invalidCreatePayloads: Array<Record<string, unknown>> = [
      { latitude: 91, longitude: 10.1815 },
      { latitude: 36.8065, longitude: 181 },
      { latitude: 36.8065 },
      { latitude: null, longitude: 10.1815 },
      { radiusM: 29 },
      { radiusM: 5001 },
      { radiusM: 150.5 },
    ];
    for (const payload of invalidCreatePayloads) {
      const response = await api('/qr', 'POST', payload);
      expect(response.status, JSON.stringify(payload)).toBe(400);
    }

    const patched = await api(`/qr/${venue.id}`, 'PATCH', {
      latitude: null,
      longitude: null,
      radiusM: 300,
    });
    expect(patched.status).toBe(200);
    expect((await readBody(patched)).qr).toMatchObject({
      latitude: null,
      longitude: null,
      radiusM: 300,
    });

    const partialPatch = await api(`/qr/${venue.id}`, 'PATCH', { latitude: 36.8 });
    expect(partialPatch.status).toBe(400);
  });
});

describe('loyalty public config, join and card session', () => {
  it('serves public config with no-store, increments scans and hides data for inactive/invalid codes', async () => {
    const { qr, code } = await setupPublic();
    const response = await publicApi(code, null, 'GET');
    expect(response.status).toBe(200);
    expectNoStore(response);
    const payload = await readBody(response);
    expect(payload.program).toMatchObject({
      mode: 'stamps',
      name: 'Carte Café',
      targetStamps: 3,
      welcomeStamp: false,
      creditLimit: 10,
      creditPeriod: 'day',
      rewardTitle: 'Un café offert',
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 10,
      themeKey: 'classic',
    });
    expect(payload.business).toEqual({ name: 'Alice Beauty', logo: null });
    expect(payload.qr).toEqual({
      publicCode: code,
      label: 'Comptoir',
      location: 'Entrée',
      latitude: null,
      longitude: null,
      radiusM: 150,
    });
    expect(payload.turnstileSiteKey).toBeNull();
    expect(payload.program).not.toHaveProperty('retentionServiceId');

    const scanCountOf = () =>
      db.query<{ scan_count: number }>(
        'SELECT scan_count FROM loyalty_qr_codes WHERE id = ?',
        qr.id,
      )[0].scan_count;
    expect(scanCountOf()).toBe(1);

    // Repeat scans from the same device/IP on the same day do not inflate the
    // counter, while a different device counts as a new scan.
    expect((await publicApi(code, null, 'GET')).status).toBe(200);
    expect(scanCountOf()).toBe(1);
    expect((await publicApi(code, null, 'GET', undefined, '', { device: 'device-other' })).status).toBe(200);
    expect(scanCountOf()).toBe(2);
    // A missing KV guard skips counting rather than failing the config read.
    const savedTokens = (env as any).TOKENS;
    (env as any).TOKENS = undefined;
    try {
      expect((await publicApi(code, null, 'GET', undefined, '', { device: 'device-third' })).status).toBe(200);
      expect(scanCountOf()).toBe(2);
    } finally {
      (env as any).TOKENS = savedTokens;
    }

    // Unknown code.
    const unknown = await publicApi('ZZZZZZZZZZ', null, 'GET');
    expect(unknown.status).toBe(404);
    expectNoStore(unknown);

    // Wrong method.
    const wrongMethod = await publicApi(code, null, 'POST', {});
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('GET');
    expectNoStore(wrongMethod);

    // Deactivated QR.
    await api(`/qr/${qr.id}`, 'PATCH', { active: false });
    expect((await publicApi(code, null, 'GET')).status).toBe(404);

    // Reactivated QR but inactive program.
    await api(`/qr/${qr.id}`, 'PATCH', { active: true });
    await api('/program', 'PUT', { active: false });
    expect((await publicApi(code, null, 'GET')).status).toBe(404);
  });

  it('routes public loyalty through the shared public handler without caching', async () => {
    const { code } = await setupPublic();
    const response = await handlePublicCampaignRoute(
      new Request(`https://example.test/api/public/loyalty/${code}`),
      env,
    );
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect((await readBody(response)).qr.publicCode).toBe(code);
  });

  it('joins with first name + phone, stores consent, creates retention customer/card and reopens on another device', async () => {
    const { code, qr } = await setupPublic();

    const badTerms = await join(code, { acceptTerms: false });
    expect(badTerms.response.status).toBe(400);
    const badPhone = await join(code, { phone: 'abc' });
    expect(badPhone.response.status).toBe(400);
    const blankName = await join(code, { firstName: '   ' });
    expect(blankName.response.status).toBe(400);

    const first = await joinOk(
      code,
      {
        firstName: 'Amira Ben Ali',
        phone: '22123456',
        whatsappConsent: true,
        locale: 'en',
      },
      { device: 'device-old' },
    );
    expect(first.created).toBe(true);
    expect(first.card).toMatchObject({
      firstName: 'Amira',
      balance: 0,
      targetStamps: 3,
      lifetimeStamps: 0,
      status: 'active',
      rewardReady: false,
      stampsRemaining: 3,
      welcomeStampPending: false,
    });
    expect(first.token).toMatch(/^cs_[0-9a-f]{64}$/);
    expect(first.tokenExpiresAt).toEqual(expect.any(String));
    // Public payload only exposes first name and progress.
    const serialized = JSON.stringify(first);
    expect(serialized).not.toContain('22123456');
    expect(serialized).not.toContain('Ben Ali');

    const customer = db.query<any>(
      'SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ?',
      alice.businessId,
      '+21622123456',
    )[0];
    expect(customer).toMatchObject({
      full_name: 'Amira Ben Ali',
      phone_e164: '+21622123456',
      preferred_locale: 'en',
      status: 'active',
    });
    const consent = db.query<any>(
      'SELECT * FROM retention_customer_consents WHERE business_id = ? AND customer_id = ?',
      alice.businessId,
      customer.id,
    )[0];
    expect(consent).toMatchObject({ channel: 'whatsapp', status: 'granted', source: 'loyalty_qr' });

    const cardRow = db.query<any>(
      'SELECT * FROM loyalty_cards WHERE business_id = ? AND customer_id = ?',
      alice.businessId,
      customer.id,
    )[0];
    expect(cardRow.joined_via_qr_id).toBe(qr.id);

    const joinEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'join'`,
      alice.businessId,
      cardRow.id,
    );
    expect(joinEvents).toHaveLength(1);
    expect(joinEvents[0].delta).toBe(0);
    expect(JSON.parse(joinEvents[0].metadata)).toMatchObject({
      qrPublicCode: code,
      locale: 'en',
      whatsappConsent: true,
      termsAcceptedAt: expect.any(String),
    });
    expect(joinEvents[0].metadata).toContain('termsAcceptedAt');

    const qrAfter = db.query<any>('SELECT * FROM loyalty_qr_codes WHERE id = ?', qr.id)[0];
    expect(qrAfter.join_count).toBe(1);

    const sessionRows = db.query<any>(
      'SELECT * FROM loyalty_card_sessions WHERE card_id = ?',
      cardRow.id,
    );
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0].token_hash).not.toBe(first.token);
    expect(sessionRows[0].device_hash).toBeTruthy();

    // Same card via token, from the device that created the session.
    const session = await publicApi(
      code,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(first.token)}`,
      { device: 'device-old' },
    );
    expect(session.status).toBe(200);
    expectNoStore(session);
    const sessionBody = await readBody(session);
    expect(sessionBody.card.id).toBe(first.card.id);
    expect(sessionBody.card.balance).toBe(0);
    expect(sessionBody.program.targetStamps).toBe(3);

    // The opaque session token cannot be replayed from another device.
    const stolen = await publicApi(
      code,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(first.token)}`,
      { device: 'device-attacker' },
    );
    expect(stolen.status).toBe(401);
    expect((await readBody(stolen)).details).toEqual({ reason: 'new_device' });

    // Reopen with the same phone on a new device: SMS OTP, same card, no duplicate.
    const reopenResult = await join(
      code,
      {
        firstName: 'Amira B.',
        phone: '+21622123456',
        locale: 'fr',
      },
      { device: 'device-new' },
    );
    expect(reopenResult.response.status, JSON.stringify(reopenResult.body)).toBe(202);
    expectNoStore(reopenResult.response);
    const otp = reopenResult.body;
    expect(otp).toMatchObject({
      otpRequired: true,
      purpose: 'claim',
      phoneMasked: expect.stringMatching(/3456$/),
      expiresAt: expect.any(String),
    });
    expect(otp.challengeId).toEqual(expect.any(String));
    expect(otp.token).toBeUndefined();
    expect(smsLog).toHaveLength(1);

    const otpCode = lastSmsCode('+21622123456');
    const mismatched = await verifyJoin(code, otp.challengeId, otpCode, {
      device: 'device-attacker',
    });
    expect(mismatched.status).toBe(403);
    expect((await readBody(mismatched)).details).toEqual({ reason: 'otp_device_mismatch' });

    const verifiedResponse = await verifyJoin(code, otp.challengeId, otpCode, {
      device: 'device-new',
    });
    expect(verifiedResponse.status).toBe(200);
    expectNoStore(verifiedResponse);
    const reopened = await readBody(verifiedResponse);
    expect(reopened.created).toBe(false);
    expect(reopened.card.id).toBe(first.card.id);
    expect(reopened.token).not.toBe(first.token);
    expect(reopened.token).toMatch(/^cs_[0-9a-f]{64}$/);

    // Verifying revokes the previous session.
    expect(
      (
        await publicApi(
          code,
          'card',
          'GET',
          undefined,
          `?token=${encodeURIComponent(first.token)}`,
          { device: 'device-old' },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await publicApi(
          code,
          'card',
          'GET',
          undefined,
          `?token=${encodeURIComponent(reopened.token)}`,
          { device: 'device-new' },
        )
      ).status,
    ).toBe(200);

    const cards = db.query<any>(
      'SELECT * FROM loyalty_cards WHERE business_id = ?',
      alice.businessId,
    );
    expect(cards).toHaveLength(1);
    const joins = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'join'`,
      alice.businessId,
      first.card.id,
    );
    expect(joins).toHaveLength(1);
    const updatedCustomer = db.query<any>(
      'SELECT preferred_locale FROM retention_customers WHERE id = ?',
      customer.id,
    )[0];
    expect(updatedCustomer.preferred_locale).toBe('fr');
  });

  it('defers the welcome stamp for new phones until the number is verified, then applies it once', async () => {
    const { code } = await setupPublic({ welcomeStamp: true, targetStamps: 3 });
    const joined = await joinOk(code, { phone: '22123456' }, { device: 'device-w' });
    expect(joined.card).toMatchObject({
      balance: 0,
      lifetimeStamps: 0,
      stampsRemaining: 3,
      status: 'active',
      welcomeStampPending: true,
    });
    const joinEvent = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'join'`,
      alice.businessId,
      joined.card.id,
    )[0];
    expect(joinEvent.delta).toBe(0);
    expect(JSON.parse(joinEvent.metadata)).toMatchObject({
      welcomeStamp: 0,
      welcomeStampPending: true,
      verified: false,
    });
    expect(
      db.query<any>('SELECT welcome_stamp_pending FROM loyalty_cards WHERE id = ?', joined.card.id)[0]
        .welcome_stamp_pending,
    ).toBe(1);

    // Reopening an existing phone requires OTP; verifying applies the welcome stamp.
    const reopened = await join(code, { phone: '22123456' }, { device: 'device-w' });
    expect(reopened.response.status).toBe(202);
    expect(reopened.body.purpose).toBe('claim');
    const verified = await verifyJoin(
      code,
      reopened.body.challengeId,
      lastSmsCode('+21622123456'),
      { device: 'device-w' },
    );
    expect(verified.status).toBe(200);
    expect((await readBody(verified)).card).toMatchObject({
      balance: 1,
      lifetimeStamps: 1,
      stampsRemaining: 2,
      status: 'active',
      welcomeStampPending: false,
    });
    const welcomeEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'earn'`,
      alice.businessId,
      joined.card.id,
    );
    expect(welcomeEvents).toHaveLength(1);
    expect(welcomeEvents[0]).toMatchObject({
      delta: 1,
      note: 'welcome_stamp',
      idempotency_key: `loyalty:welcome:${joined.card.id}`,
    });

    // Later verifications never grant the welcome stamp again.
    const again = await join(code, { phone: '22123456' }, { device: 'device-w' });
    expect(again.response.status).toBe(202);
    const againVerified = await verifyJoin(
      code,
      again.body.challengeId,
      lastSmsCode('+21622123456'),
      { device: 'device-w' },
    );
    expect(againVerified.status).toBe(200);
    const againBody = await readBody(againVerified);
    expect(againBody.card).toMatchObject({
      balance: 1,
      lifetimeStamps: 1,
      welcomeStampPending: false,
    });
    expect(
      db.query<any>(
        `SELECT id FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'earn'`,
        alice.businessId,
        joined.card.id,
      ),
    ).toHaveLength(1);
  });

  it('slides card sessions on use and rejects expired sessions', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    const { code } = await setupPublic();
    const joined = await joinOk(code, {}, { device: 'device-slide' });
    expect(joined.tokenExpiresAt).toBe('2026-04-09T10:00:00.000Z');

    vi.setSystemTime(new Date('2026-04-08T09:59:00.000Z'));
    const session = await publicApi(
      code,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(joined.token)}`,
      { device: 'device-slide' },
    );
    expect(session.status).toBe(200);
    const row = db.query<any>(
      'SELECT expires_at, last_seen_at FROM loyalty_card_sessions WHERE card_id = ?',
      joined.card.id,
    )[0];
    expect(row).toMatchObject({
      last_seen_at: '2026-04-08T09:59:00.000Z',
      expires_at: '2026-05-08T09:59:00.000Z',
    });

    vi.setSystemTime(new Date('2026-05-08T10:00:01.000Z'));
    const expired = await publicApi(
      code,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(joined.token)}`,
      { device: 'device-slide' },
    );
    expect(expired.status).toBe(401);
    expect((await readBody(expired)).details).toEqual({ reason: 'session_expired' });
  });

  it('requires verified SMS consent changes and locks OTP challenges after repeated failures', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    const { code } = await setupPublic();
    await joinOk(code, { phone: '22123456', whatsappConsent: true }, { device: 'device-a' });

    const consentRequest = await join(
      code,
      { phone: '22123456', whatsappConsent: false },
      { device: 'device-b' },
    );
    expect(consentRequest.response.status).toBe(202);
    expect(consentRequest.body.purpose).toBe('consent');
    const challengeId = consentRequest.body.challengeId as string;
    const realCode = lastSmsCode('+21622123456');
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await verifyJoin(code, challengeId, wrongCode, { device: 'device-b' });
      expect(wrong.status, `attempt ${attempt + 1}`).toBe(400);
      expect((await readBody(wrong)).details).toEqual({ reason: 'otp_invalid' });
    }
    const locked = await verifyJoin(code, challengeId, realCode, { device: 'device-b' });
    expect(locked.status).toBe(429);
    expect((await readBody(locked)).details).toEqual({ reason: 'otp_locked' });

    // Request a fresh challenge and verify the consent change.
    const retry = await join(
      code,
      { phone: '22123456', whatsappConsent: false },
      { device: 'device-b' },
    );
    expect(retry.response.status).toBe(202);
    const verified = await verifyJoin(
      code,
      retry.body.challengeId,
      lastSmsCode('+21622123456'),
      { device: 'device-b' },
    );
    expect(verified.status).toBe(200);
    const consent = db.query<any>(
      `SELECT status FROM retention_customer_consents
       WHERE business_id = ? AND customer_id = (
         SELECT id FROM retention_customers WHERE business_id = ? AND phone_e164 = ?
       ) AND channel = 'whatsapp'`,
      alice.businessId,
      alice.businessId,
      '+21622123456',
    )[0];
    expect(consent.status).toBe('revoked');

    // Expired challenges are rejected as otp_expired.
    const expiring = await join(code, { phone: '22123456' }, { device: 'device-b' });
    expect(expiring.response.status).toBe(202);
    vi.setSystemTime(new Date(Date.parse(FIXED_NOW) + 11 * 60_000));
    const expired = await verifyJoin(
      code,
      expiring.body.challengeId,
      lastSmsCode('+21622123456'),
      { device: 'device-b' },
    );
    expect(expired.status).toBe(400);
    expect((await readBody(expired)).details).toEqual({ reason: 'otp_expired' });
  });

  it('enforces the QR venue geofence on self-stamping', async () => {
    await api('/program');
    const qr = await createQr({ latitude: 36.8065, longitude: 10.1815, radiusM: 120 });
    const code = qr.publicCode as string;
    const config = await readBody(await publicApi(code, null, 'GET'));
    expect(config.qr).toMatchObject({
      latitude: 36.8065,
      longitude: 10.1815,
      radiusM: 120,
    });

    const joined = await joinOk(code);
    const missing = await credit(code, joined.token);
    expect(missing.response.status).toBe(403);
    expect(missing.error).toEqual({ reason: 'geofence_required' });

    const outside = await credit(code, joined.token, {
      latitude: 36.9,
      longitude: 10.1815,
    });
    expect(outside.response.status).toBe(403);
    expect(outside.error).toEqual({ reason: 'geofence_outside', radiusM: 120 });

    const inside = await credit(code, joined.token, {
      latitude: 36.8066,
      longitude: 10.1815,
    });
    expect(inside.response.status).toBe(200);
    expect(inside.body.card).toMatchObject({ balance: 1, lifetimeStamps: 1 });
  });

  it('requires a fresh QR scan within 10 minutes before self-stamping', async () => {
    const { qr, code } = await setupPublic();
    vi.useFakeTimers();
    const base = new Date(FIXED_NOW);
    vi.setSystemTime(base);
    const joined = await joinOk(code);

    // No QR page load on this device: the credit request is rejected.
    const unscanned = await publicApi(code, 'credit', 'POST', {
      token: joined.token,
      turnstileToken: 'credit-ok',
    });
    expect(unscanned.status).toBe(403);
    expect((await readBody(unscanned)).details).toEqual({ reason: 'scan_required' });

    // Opening the QR page starts the scan window and writes a short-lived marker.
    const config = await publicApi(code, null, 'GET');
    expect(config.status).toBe(200);
    const markerKey = (env as any).TOKENS.keys().find((key: string) =>
      key.startsWith(`loyalty:fresh-scan:${qr.id}:`),
    );
    expect(markerKey).toBeTruthy();
    expect((env as any).TOKENS.ttlOf(markerKey)).toBe(15 * 60);

    const fresh = await publicApi(code, 'credit', 'POST', {
      token: joined.token,
      turnstileToken: 'credit-ok',
      requestId: 'fresh-scan-request-1',
    });
    expect(fresh.status).toBe(200);

    // Eleven minutes later the stale marker no longer authorizes a stamp.
    vi.setSystemTime(new Date(base.getTime() + 11 * 60_000));
    const stale = await publicApi(code, 'credit', 'POST', {
      token: joined.token,
      turnstileToken: 'credit-ok',
      requestId: 'fresh-scan-request-2',
    });
    expect(stale.status).toBe(403);
    expect((await readBody(stale)).details).toEqual({ reason: 'scan_required' });

    // Re-opening the QR page refreshes the window.
    expect((await publicApi(code, null, 'GET')).status).toBe(200);
    const rescanned = await publicApi(code, 'credit', 'POST', {
      token: joined.token,
      turnstileToken: 'credit-ok',
      requestId: 'fresh-scan-request-3',
    });
    expect(rescanned.status).toBe(200);
  });

  it('rejects invalid, foreign-tenant and archived-customer access', async () => {
    const { code } = await setupPublic();
    const joined = await joinOk(code);

    expect((await publicApi(code, 'card', 'GET', undefined, '?token=garbage')).status).toBe(401);
    expect((await publicApi(code, 'card', 'GET')).status).toBe(401);
    expect((await publicApi(code, 'card', 'GET', undefined, `?token=${encodeURIComponent(joined.token)}x`)).status).toBe(401);

    // Bob's QR code must not accept Alice's card token.
    const bobProgram = await api('/program', 'PUT', { name: 'Bob Card' }, bob.token);
    expect(bobProgram.status).toBe(200);
    const bobQr = (await readBody(await api('/qr', 'POST', {}, bob.token))).qr;
    const crossCard = await publicApi(
      bobQr.publicCode,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(joined.token)}`,
    );
    expect(crossCard.status).toBe(401);

    // Archived customer cannot join again.
    db.prepare(
      `UPDATE retention_customers SET status = 'archived' WHERE business_id = ? AND phone_e164 = ?`,
    )
      .bind(alice.businessId, '+21622123456')
      .run();
    const archivedJoin = await join(code, { phone: '22123456' });
    expect(archivedJoin.response.status).toBe(409);
  });

  it('enforces fail-closed Turnstile, phone/card/device/IP throttles', async () => {
    const { code } = await setupPublic();

    // Missing Turnstile secret fails closed instead of silently disabling checks.
    (env as any).TURNSTILE_SECRET_KEY = undefined;
    const unconfigured = await join(code, { phone: '27111222' });
    expect(unconfigured.response.status).toBe(403);
    expect((await readBody(unconfigured.response)).details).toEqual({
      reason: 'turnstile',
      code: 'turnstile_unconfigured',
    });
    (env as any).TURNSTILE_SECRET_KEY = 'turnstile-secret.test';

    // Production path: the Workers Rate Limiting binding handles throttles
    // without writing to KV. Limiter denials and limiter errors fail closed.
    const rateLimit = vi.fn(async () => ({ success: false }));
    (env as Env & { LOYALTY_RATE_LIMITER?: { limit: typeof rateLimit } }).LOYALTY_RATE_LIMITER = {
      limit: rateLimit,
    };
    const limitedJoin = await join(code);
    expect(limitedJoin.response.status).toBe(429);
    expect(rateLimit).toHaveBeenCalledWith({
      key: expect.stringContaining(`loyalty:throttle:join:${alice.businessId}:`),
    });
    rateLimit.mockRejectedValueOnce(new Error('limiter down'));
    expect((await join(code)).response.status).toBe(429);
    (env as unknown as Record<string, unknown>).LOYALTY_RATE_LIMITER = undefined;

    const phoneHash = await sha256Hex('+21622123456');
    await env.TOKENS.put(`loyalty:throttle:join:${alice.businessId}:${phoneHash}`, '30');
    const throttledJoin = await join(code);
    expect(throttledJoin.response.status).toBe(429);
    await env.TOKENS.put(`loyalty:throttle:join:${alice.businessId}:${phoneHash}`, '0');

    const joined = await joinOk(code);
    await env.TOKENS.put(`loyalty:throttle:credit:${alice.businessId}:${joined.card.id}`, '30');
    const throttledCredit = await credit(code, joined.token);
    expect(throttledCredit.response.status).toBe(429);
    await env.TOKENS.put(`loyalty:throttle:credit:${alice.businessId}:${joined.card.id}`, '0');

    // Device and IP buckets are enforced alongside the per-card bucket.
    const seenCreditKeys: string[] = [];
    const deviceLimiter = vi.fn(async ({ key }: { key: string }) => {
      seenCreditKeys.push(key);
      return { success: !key.includes(':credit:device:') };
    });
    (env as Env & { LOYALTY_RATE_LIMITER?: { limit: typeof deviceLimiter } }).LOYALTY_RATE_LIMITER = {
      limit: deviceLimiter,
    };
    expect((await credit(code, joined.token)).response.status).toBe(429);
    expect(seenCreditKeys).toEqual([
      `loyalty:throttle:credit:${alice.businessId}:${joined.card.id}`,
      expect.stringContaining(`loyalty:throttle:credit:device:${alice.businessId}:`),
    ]);
    const ipLimiter = vi.fn(async ({ key }: { key: string }) => ({
      success: !key.includes(':credit:ip:'),
    }));
    (env as Env & { LOYALTY_RATE_LIMITER?: { limit: typeof ipLimiter } }).LOYALTY_RATE_LIMITER = {
      limit: ipLimiter,
    };
    expect((await credit(code, joined.token)).response.status).toBe(429);
    expect(ipLimiter).toHaveBeenCalledWith({
      key: expect.stringContaining(`loyalty:throttle:credit:ip:${alice.businessId}:`),
    });
    (env as unknown as Record<string, unknown>).LOYALTY_RATE_LIMITER = undefined;

    await env.TOKENS.put(`loyalty:throttle:code:${alice.businessId}:${joined.card.id}`, '20');
    const throttledCode = await publicApi(code, 'redemption', 'POST', { token: joined.token });
    expect(throttledCode.status).toBe(429);

    // Turnstile enforced with the configured secret: missing/invalid tokens
    // fail before or at Siteverify and credit requires the loyalty_credit action.
    const siteverify = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const params = new URLSearchParams(String(init?.body ?? ''));
      const token = params.get('response');
      if (token === 'good-token' || token === 'join-ok') {
        return jsonResponse({ success: true, action: 'loyalty_join' });
      }
      if (token === 'credit-ok') {
        return jsonResponse({ success: true, action: 'loyalty_credit' });
      }
      return jsonResponse({ success: false });
    });
    vi.stubGlobal('fetch', siteverify);

    const blocked = await join(code, { phone: '27111222', turnstileToken: undefined });
    expect(blocked.response.status).toBe(403);
    expect(blocked.body).toBeNull();
    const blockedBody = await readBody(blocked.response);
    expect(blockedBody.details).toEqual({ reason: 'turnstile' });
    expect(siteverify).not.toHaveBeenCalled();

    const badToken = await join(code, { phone: '27111222', turnstileToken: 'bad-token' });
    expect(badToken.response.status).toBe(403);
    expect((await readBody(badToken.response)).details).toEqual({ reason: 'turnstile' });
    expect(siteverify).toHaveBeenCalledTimes(1);

    const accepted = await join(code, { phone: '27111222', turnstileToken: 'good-token' });
    expect(accepted.response.status).toBe(201);
    expect(siteverify).toHaveBeenCalledTimes(2);

    const creditNoToken = await credit(code, joined.token, { turnstileToken: undefined });
    expect(creditNoToken.response.status).toBe(403);
    expect(creditNoToken.error).toEqual({ reason: 'turnstile' });

    const creditWrongAction = await credit(code, joined.token, { turnstileToken: 'good-token' });
    expect(creditWrongAction.response.status).toBe(403);
    expect(creditWrongAction.error).toEqual({ reason: 'turnstile' });

    const creditOk = await credit(code, joined.token, { turnstileToken: 'credit-ok' });
    expect(creditOk.response.status).toBe(200);

    // Siteverify network failures fail closed too.
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));
    const networkFailure = await credit(code, joined.token, { turnstileToken: 'credit-ok' });
    expect(networkFailure.response.status).toBe(403);
    expect(networkFailure.error).toEqual({ reason: 'turnstile' });
  });
});

describe('loyalty stamp frequency, periods and timezone', () => {
  it('enforces the daily limit, returns next eligibility and keeps request replays idempotent', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 8,
      creditLimit: 1,
      creditPeriod: 'day',
    });
    const joined = await joinOk(code);

    const first = await credit(code, joined.token, { requestId: 'daily-request-1' });
    expect(first.response.status).toBe(200);
    expect(first.body).toMatchObject({
      rewardUnlocked: false,
      replayed: false,
      card: {
        balance: 1,
        lifetimeStamps: 1,
        stampsRemaining: 7,
        nextCreditAt: '2026-03-11T00:00:00.000Z',
      },
    });
    expectNoStore(first.response);

    const second = await credit(code, joined.token, { requestId: 'daily-request-2' });
    expect(second.response.status).toBe(409);
    expect(second.error).toEqual({
      reason: 'period_limit',
      nextCreditAt: '2026-03-11T00:00:00.000Z',
    });
    expect(second.body.card).toBeUndefined();
    // The denied request must leave the card's limit info visible on read.
    const session = await publicApi(
      code,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(joined.token)}`,
    );
    expect((await readBody(session)).card).toMatchObject({
      balance: 1,
      nextCreditAt: '2026-03-11T00:00:00.000Z',
    });

    // Replaying the settled request still returns 200 and adds nothing, even
    // though the period limit is now reached.
    const replay = await credit(code, joined.token, { requestId: 'daily-request-1' });
    expect(replay.response.status).toBe(200);
    expect(replay.body).toMatchObject({
      replayed: true,
      card: { balance: 1, lifetimeStamps: 1 },
    });

    const earnEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'earn'`,
      alice.businessId,
      joined.card.id,
    );
    expect(earnEvents).toHaveLength(1);

    // Next day is eligible again.
    vi.setSystemTime(new Date('2026-03-11T00:00:01.000Z'));
    const nextDay = await credit(code, joined.token, { requestId: 'daily-request-3' });
    expect(nextDay.response.status).toBe(200);
    expect(nextDay.body.card).toMatchObject({ balance: 2, lifetimeStamps: 2 });
  });

  it('uses the business timezone for the daily boundary', async () => {
    db.prepare(`UPDATE businesses SET timezone = 'Africa/Tunis' WHERE id = ?`)
      .bind(alice.businessId)
      .run();
    vi.useFakeTimers();
    // 23:30 UTC = 00:30 next day in Tunis (UTC+1).
    vi.setSystemTime(new Date('2026-03-10T23:30:00.000Z'));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 8,
      creditLimit: 1,
      creditPeriod: 'day',
    });
    const joined = await joinOk(code);
    const first = await credit(code, joined.token, { requestId: 'tz-request-1' });
    expect(first.response.status).toBe(200);
    const earn = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'earn'`,
      alice.businessId,
      joined.card.id,
    )[0];
    expect(earn.local_date).toBe('2026-03-11');

    const second = await credit(code, joined.token, { requestId: 'tz-request-2' });
    expect(second.response.status).toBe(409);
    expect(second.error.nextCreditAt).toBe('2026-03-11T23:00:00.000Z');
  });

  it('computes weekly limits starting Monday and monthly limits per calendar month', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-11T10:00:00.000Z')); // Wednesday
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 8,
      creditLimit: 2,
      creditPeriod: 'week',
    });
    const joined = await joinOk(code);
    expect((await credit(code, joined.token, { requestId: 'week-request-1' })).response.status).toBe(200);
    expect((await credit(code, joined.token, { requestId: 'week-request-2' })).response.status).toBe(200);
    const capped = await credit(code, joined.token, { requestId: 'week-request-3' });
    expect(capped.response.status).toBe(409);
    expect(capped.error).toEqual({
      reason: 'period_limit',
      nextCreditAt: '2026-03-16T00:00:00.000Z',
    });

    // Sunday is still the same Monday-based week.
    vi.setSystemTime(new Date('2026-03-15T23:59:00.000Z'));
    expect((await credit(code, joined.token, { requestId: 'week-request-4' })).response.status).toBe(409);

    // Monday starts a fresh week.
    vi.setSystemTime(new Date('2026-03-16T00:00:01.000Z'));
    const monday = await credit(code, joined.token, { requestId: 'week-request-5' });
    expect(monday.response.status).toBe(200);
    expect(monday.body.card.balance).toBe(3);

    // Monthly period rolls over on the first of next month.
    await setProgram({ targetStamps: 8, creditLimit: 1, creditPeriod: 'month' });
    vi.setSystemTime(new Date('2026-03-31T10:00:00.000Z'));
    const monthlyJoin = await joinOk(code, { phone: '29111222' });
    expect((await credit(code, monthlyJoin.token, { requestId: 'month-request-1' })).response.status).toBe(200);
    const monthCapped = await credit(code, monthlyJoin.token, { requestId: 'month-request-2' });
    expect(monthCapped.response.status).toBe(409);
    expect(monthCapped.error).toEqual({
      reason: 'period_limit',
      nextCreditAt: '2026-04-01T00:00:00.000Z',
    });
    vi.setSystemTime(new Date('2026-04-01T00:00:01.000Z'));
    expect((await credit(code, monthlyJoin.token, { requestId: 'month-request-3' })).response.status).toBe(200);
  });
});

describe('loyalty reward lifecycle', () => {
  it('unlocks a reward at target, issues short-lived codes, validates once and resets the card', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 3,
      creditLimit: 10,
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 10,
    });
    const joined = await joinOk(code);
    const token = joined.token as string;
    const cardId = joined.card.id as string;

    expect((await credit(code, token, { requestId: 'reward-request-1' })).response.status).toBe(200);
    expect((await credit(code, token, { requestId: 'reward-request-2' })).response.status).toBe(200);
    const third = await credit(code, token, { requestId: 'reward-request-3' });
    expect(third.response.status).toBe(200);
    expect(third.body.rewardUnlocked).toBe(true);
    expect(third.body.card).toMatchObject({
      balance: 3,
      lifetimeStamps: 3,
      status: 'reward_ready',
      rewardReady: true,
      rewardUnlockedAt: FIXED_NOW,
      rewardExpiresAt: '2026-04-09T10:00:00.000Z',
      stampsRemaining: 0,
    });
    const rewardIssued = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'reward_issued'`,
      alice.businessId,
      cardId,
    );
    expect(rewardIssued).toHaveLength(1);

    // No further stamps while reward is pending.
    const blocked = await credit(code, token, { requestId: 'reward-request-4' });
    expect(blocked.response.status).toBe(409);
    expect(blocked.error).toEqual({
      reason: 'reward_ready',
      rewardExpiresAt: '2026-04-09T10:00:00.000Z',
    });

    // Generate a redemption code.
    const issuedRes = await publicApi(code, 'redemption', 'POST', { token });
    expect(issuedRes.status).toBe(200);
    expectNoStore(issuedRes);
    const issued = await readBody(issuedRes);
    expect(issued.code).toMatch(/^[A-Z23456789]{8}$/);
    expect(issued.codeExpiresAt).toBe('2026-03-10T10:10:00.000Z');
    expect(issued.expiresAt).toBe('2026-04-09T10:00:00.000Z');
    expect(issued.redemption).toMatchObject({
      rewardTitle: 'Un café offert',
      status: 'issued',
      issuedAt: FIXED_NOW,
    });
    expect(issued.redemption).not.toHaveProperty('codeHash');

    // Requesting again rotates the code: previous issued code is expired.
    const rotated = await readBody(
      await publicApi(code, 'redemption', 'POST', { token }),
    );
    const oldRows = db.query<any>(
      `SELECT status FROM loyalty_redemptions WHERE business_id = ? AND code_hash = ?`,
      alice.businessId,
      await sha256Hex(`loyalty-redemption:${alice.businessId}:${issued.code}`),
    );
    expect(oldRows[0].status).toBe('expired');
    const issuedCount = db.query<{ count: number }>(
      `SELECT COUNT(*) AS count FROM loyalty_redemptions
       WHERE business_id = ? AND card_id = ? AND status = 'issued'`,
      alice.businessId,
      cardId,
    )[0].count;
    expect(issuedCount).toBe(1);

    // Pending list shows it; unknown code is 404; cross-tenant code is 404.
    const pending = await readBody(await api('/redemptions?status=pending'));
    expect(pending.redemptions).toHaveLength(1);
    expect(pending.redemptions[0]).toMatchObject({
      rewardTitle: 'Un café offert',
      status: 'issued',
      codeActive: true,
      cardBalance: 3,
      cardStatus: 'reward_ready',
    });
    expect(pending.redemptions[0]).not.toHaveProperty('code');
    expect(pending.redemptions[0]).not.toHaveProperty('codeHash');

    expect((await api('/redemptions/validate', 'POST', { code: 'WRONG123' })).status).toBe(404);
    expect((await api('/redemptions/validate', 'POST', { code: rotated.code }, bob.token)).status).toBe(404);
    expect((await api('/redemptions/validate', 'POST', { code: 'abc' })).status).toBe(400);

    // Staff validates the reward at the counter.
    const validated = await api('/redemptions/validate', 'POST', { code: rotated.code }, staff.token);
    expect(validated.status).toBe(200);
    expectNoStore(validated);
    const validatedBody = await readBody(validated);
    expect(validatedBody.card).toMatchObject({
      balance: 0,
      status: 'active',
      lifetimeStamps: 3,
      rewardUnlockedAt: null,
      rewardExpiresAt: null,
      stampsRemaining: 3,
    });
    expect(validatedBody.redemption).toMatchObject({
      status: 'redeemed',
      redeemedAt: FIXED_NOW,
    });

    const redeemEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'redeem'`,
      alice.businessId,
      cardId,
    );
    expect(redeemEvents).toHaveLength(1);
    expect(redeemEvents[0].delta).toBe(-3);
    expect(JSON.parse(redeemEvents[0].metadata)).toMatchObject({
      rewardTitle: 'Un café offert',
    });

    // Reusing the code fails; history now lists it; card can earn again.
    const reused = await api('/redemptions/validate', 'POST', { code: rotated.code });
    expect(reused.status).toBe(409);
    const history = await readBody(await api('/redemptions?status=history'));
    // Both the rotated (expired) code and the redeemed one are history.
    expect(history.redemptions).toHaveLength(2);
    expect(history.redemptions.map((row: any) => row.status).sort()).toEqual(['expired', 'redeemed']);
    expect(history.redemptions.every((row: any) => row.codeActive === false)).toBe(true);
    const afterReset = await credit(code, token, { requestId: 'reward-request-5' });
    expect(afterReset.response.status).toBe(200);
    expect(afterReset.body.card).toMatchObject({
      balance: 1,
      lifetimeStamps: 4,
      status: 'active',
    });
  });

  it('lists reward-ready cards automatically and redeems the reward by card id', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 10,
    });
    const joined = await joinAndCredit(code, 2);
    const cardId = joined.cardId;

    // The card appears in the pending list without any customer code request.
    const pending = await readBody(await api('/redemptions?status=pending'));
    expect(pending.redemptions).toHaveLength(1);
    expect(pending.redemptions[0]).toMatchObject({
      id: cardId,
      cardId,
      rewardTitle: 'Un café offert',
      status: 'issued',
      codeActive: true,
      cardBalance: 2,
      cardTargetStamps: 2,
      cardStatus: 'reward_ready',
      customerFirstName: 'Amira',
      issuedAt: FIXED_NOW,
      expiresAt: '2026-04-09T10:00:00.000Z',
      pendingSource: 'card',
    });
    expect(pending.redemptions[0]).not.toHaveProperty('code');
    expect(pending.redemptions[0]).not.toHaveProperty('codeHash');

    const beforeKpis = await readBody(await api('/kpis'));
    expect(beforeKpis.kpis).toMatchObject({
      pendingRedemptions: 1,
      totalRedemptions: 0,
    });

    // Cross-tenant validation is rejected; missing/ambiguous payloads are 400.
    expect((await api('/redemptions/validate', 'POST', { cardId }, bob.token)).status).toBe(404);
    expect((await api('/redemptions/validate', 'POST', {})).status).toBe(400);
    expect(
      (await api('/redemptions/validate', 'POST', { cardId, code: 'ABCDEFGH' })).status,
    ).toBe(400);

    // Staff hands over the reward with one click from the pending list.
    const validated = await api('/redemptions/validate', 'POST', { cardId }, staff.token);
    expect(validated.status).toBe(200);
    expectNoStore(validated);
    const validatedBody = await readBody(validated);
    expect(validatedBody.card).toMatchObject({
      id: cardId,
      firstName: 'Amira',
      balance: 0,
      status: 'active',
      rewardReady: false,
      lifetimeStamps: 2,
      rewardUnlockedAt: null,
      rewardExpiresAt: null,
      stampsRemaining: 2,
    });
    expect(validatedBody.redemption).toMatchObject({
      rewardTitle: 'Un café offert',
      status: 'redeemed',
      redeemedAt: FIXED_NOW,
      expiresAt: '2026-04-09T10:00:00.000Z',
    });

    const redeemEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'redeem'`,
      alice.businessId,
      cardId,
    );
    expect(redeemEvents).toHaveLength(1);
    expect(redeemEvents[0].delta).toBe(-2);
    expect(JSON.parse(redeemEvents[0].metadata)).toMatchObject({
      rewardTitle: 'Un café offert',
    });

    // Pending is now empty, history holds the redeemed reward, KPIs update.
    const pendingAfter = await readBody(await api('/redemptions?status=pending'));
    expect(pendingAfter.redemptions).toEqual([]);
    const history = await readBody(await api('/redemptions?status=history'));
    expect(history.redemptions).toHaveLength(1);
    expect(history.redemptions[0]).toMatchObject({
      cardId,
      status: 'redeemed',
      codeActive: false,
      pendingSource: 'redemption',
      customerFirstName: 'Amira',
    });
    const afterKpis = await readBody(await api('/kpis'));
    expect(afterKpis.kpis).toMatchObject({
      pendingRedemptions: 0,
      totalRedemptions: 1,
      lifetimeStamps: 2,
    });

    // A second click cannot redeem the same reward twice.
    const duplicate = await api('/redemptions/validate', 'POST', { cardId });
    expect(duplicate.status).toBe(409);
    expect(
      db.query<any>(
        `SELECT COUNT(*) AS count FROM loyalty_events
         WHERE business_id = ? AND card_id = ? AND type = 'redeem'`,
        alice.businessId,
        cardId,
      )[0].count,
    ).toBe(1);

    // The reset card can start collecting stamps for the next reward.
    const afterReset = await credit(code, joined.token, {
      requestId: 'card-redeem-next-request',
    });
    expect(afterReset.response.status).toBe(200);
    expect(afterReset.body.card).toMatchObject({ balance: 1, status: 'active' });
  });

  it('rejects card-id validation for an expired reward and for the manager who unlocked it', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 2, creditLimit: 10, rewardExpiryDays: 1 });
    const expiring = await joinAndCredit(code, 2, { phone: '23123456' });
    vi.setSystemTime(new Date('2026-03-11T10:00:01.000Z'));
    const expired = await api('/redemptions/validate', 'POST', { cardId: expiring.cardId });
    expect(expired.status).toBe(409);
    expect((await readBody(expired)).message).toMatch(/no longer available/i);
    expect(
      db.query<any>('SELECT status FROM loyalty_cards WHERE id = ?', expiring.cardId)[0].status,
    ).toBe('active');

    vi.setSystemTime(new Date(FIXED_NOW));
    const { code: secondCode } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 30,
    });
    const joined = await joinOk(secondCode, { phone: '24123456' });
    const adjust = await api(
      `/cards/${joined.card.id}/adjust`,
      'POST',
      { delta: 2, reason: 'Geste commercial', idempotencyKey: 'unlock-self-card' },
      manager.token,
    );
    expect(adjust.status).toBe(200);
    const self = await api(
      '/redemptions/validate',
      'POST',
      { cardId: joined.card.id },
      manager.token,
    );
    expect(self.status).toBe(403);
    expect((await readBody(self)).details).toEqual({ reason: 'self_redemption' });
    const validated = await api(
      '/redemptions/validate',
      'POST',
      { cardId: joined.card.id },
      staff.token,
    );
    expect(validated.status).toBe(200);
    expect((await readBody(validated)).card).toMatchObject({ balance: 0, status: 'active' });
  });

  it('cancels a pending reward atomically and blocks cancellation when none is pending', async () => {
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 2, creditLimit: 10 });
    const { token, cardId } = await joinAndCredit(code, 2);

    const beforeCancel = await publicApi(code, 'redemption', 'POST', { token });
    expect(beforeCancel.status).toBe(200);
    const issuedBeforeCancel = await readBody(beforeCancel);

    const pendingStatus = db.query<any>(
      `SELECT status FROM loyalty_cards WHERE id = ?`,
      cardId,
    )[0].status;
    expect(pendingStatus).toBe('reward_ready');

    const staffDenied = await api(`/cards/${cardId}/cancel-reward`, 'POST', {
      reason: 'Geste commercial',
    }, staff.token);
    expect(staffDenied.status).toBe(403);

    const cancelled = await api(`/cards/${cardId}/cancel-reward`, 'POST', {
      reason: 'Geste commercial',
    }, manager.token);
    expect(cancelled.status).toBe(200);
    const cancelledBody = await readBody(cancelled);
    expect(cancelledBody.card).toMatchObject({
      balance: 0,
      status: 'active',
      rewardReady: false,
      rewardUnlockedAt: null,
      rewardExpiresAt: null,
    });
    expect(cancelledBody.redemptions[0].status).toBe('cancelled');
    const cancelEvent = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'cancel_reward'`,
      alice.businessId,
      cardId,
    );
    expect(cancelEvent).toHaveLength(1);
    expect(cancelEvent[0].delta).toBe(-2);
    expect(cancelEvent[0].note).toBe('Geste commercial');

    const secondCancel = await api(`/cards/${cardId}/cancel-reward`, 'POST', {});
    expect(secondCancel.status).toBe(409);
    // The cancelled code cannot be validated.
    const validate = await api('/redemptions/validate', 'POST', { code: issuedBeforeCancel.code });
    expect(validate.status).toBe(409);
    expect((await api('/redemptions/validate', 'POST', { code: 'ABC23456' })).status).toBe(404);
  });

  it('expires a lapsed reward lazily, keeps lifetime totals, expires its code and records an expire event', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 1,
      redemptionTtlMinutes: 10,
    });
    const { token, cardId } = await joinAndCredit(code, 2);
    const issued = await readBody(await publicApi(code, 'redemption', 'POST', { token }));
    expect(issued.codeExpiresAt).toBe('2026-03-10T10:10:00.000Z');

    // Advance beyond both the code TTL and the 1-day reward expiry.
    vi.setSystemTime(new Date('2026-03-11T10:00:01.000Z'));
    const session = await publicApi(
      code,
      'card',
      'GET',
      undefined,
      `?token=${encodeURIComponent(token)}`,
    );
    const sessionBody = await readBody(session);
    expect(sessionBody.card).toMatchObject({
      balance: 0,
      lifetimeStamps: 2,
      status: 'active',
      rewardReady: false,
      rewardUnlockedAt: null,
      rewardExpiresAt: null,
      stampsRemaining: 2,
    });

    const cardRow = db.query<any>('SELECT * FROM loyalty_cards WHERE id = ?', cardId)[0];
    expect(cardRow).toMatchObject({ balance: 0, status: 'active', lifetime_stamps: 2 });

    const expireEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'expire'`,
      alice.businessId,
      cardId,
    );
    expect(expireEvents).toHaveLength(1);
    expect(expireEvents[0].delta).toBe(-2);
    expect(JSON.parse(expireEvents[0].metadata)).toEqual({
      expiredAt: '2026-03-11T10:00:00.000Z',
    });
    const redemptionRow = db.query<any>(
      'SELECT * FROM loyalty_redemptions WHERE business_id = ? AND card_id = ?',
      alice.businessId,
      cardId,
    )[0];
    expect(redemptionRow.status).toBe('expired');

    // Expiry is idempotent on subsequent reads.
    await publicApi(code, 'card', 'GET', undefined, `?token=${encodeURIComponent(token)}`);
    const eventsAfter = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'expire'`,
      alice.businessId,
      cardId,
    );
    expect(eventsAfter).toHaveLength(1);
  });

  it('rejects an expired one-time redemption code and marks it expired', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 5,
    });
    const { token, cardId } = await joinAndCredit(code, 2);
    const issued = await readBody(await publicApi(code, 'redemption', 'POST', { token }));
    expect(issued.codeExpiresAt).toBe('2026-03-10T10:05:00.000Z');
    expect(issued.expiresAt).toBe('2026-04-09T10:00:00.000Z');

    vi.setSystemTime(new Date('2026-03-10T10:05:01.000Z'));
    const validate = await api('/redemptions/validate', 'POST', { code: issued.code });
    expect(validate.status).toBe(409);
    const redemptionRow = db.query<any>(
      'SELECT status FROM loyalty_redemptions WHERE business_id = ? AND card_id = ?',
      alice.businessId,
      cardId,
    )[0];
    expect(redemptionRow.status).toBe('expired');
    // The reward itself is still pending, so the customer can refresh the code.
    const cardRow = db.query<any>('SELECT status FROM loyalty_cards WHERE id = ?', cardId)[0];
    expect(cardRow.status).toBe('reward_ready');
    const refreshed = await publicApi(code, 'redemption', 'POST', { token });
    expect(refreshed.status).toBe(200);
    const refreshedBody = await readBody(refreshed);
    expect(refreshedBody.code).not.toBe(issued.code);
    expect((await api('/redemptions/validate', 'POST', { code: refreshedBody.code })).status).toBe(200);
  });
});

describe('loyalty manual card adjustments and KPIs', () => {
  it('adjusts cards with idempotency, clamps to target, unlocks rewards and records audit/events', async () => {
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 3, creditLimit: 10 });
    const { token, cardId } = await joinAndCredit(code, 1);

    const staffDenied = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: 5,
      reason: 'Correction caisse',
      idempotencyKey: 'adj-key-1',
    }, staff.token);
    expect(staffDenied.status).toBe(403);

    const adjust = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: 5,
      reason: 'Correction caisse',
      idempotencyKey: 'adj-key-1',
    }, manager.token);
    expect(adjust.status).toBe(200);
    expect((await readBody(adjust)).card).toMatchObject({
      balance: 3,
      status: 'reward_ready',
    });

    // Replaying the same key returns the settled card without re-applying.
    const replay = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: 5,
      reason: 'Correction caisse',
      idempotencyKey: 'adj-key-1',
    }, manager.token);
    expect(replay.status).toBe(200);
    expect((await readBody(replay)).replayed).toBe(true);
    const adjustEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'adjust'`,
      alice.businessId,
      cardId,
    );
    expect(adjustEvents).toHaveLength(1);
    expect(adjustEvents[0].delta).toBe(2);
    expect(JSON.parse(adjustEvents[0].metadata)).toMatchObject({
      balanceBefore: 1,
      balanceAfter: 3,
      requestedDelta: 5,
    });
    const rewardEvents = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'reward_issued'`,
      alice.businessId,
      cardId,
    );
    expect(rewardEvents).toHaveLength(1);

    // Adjusting a reward-ready card is rejected.
    const whileReady = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: -1,
      reason: 'Nope',
    });
    expect(whileReady.status).toBe(409);

    // Cancel the reward, then negative guards release their claim.
    await api(`/cards/${cardId}/cancel-reward`, 'POST', {});
    const negative = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: -1,
      reason: 'Trop',
      idempotencyKey: 'adj-key-neg',
    });
    expect(negative.status).toBe(409);
    const claimedAfterFailure = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND idempotency_key = ?`,
      alice.businessId,
      `loyalty:adjust:${alice.businessId}:${cardId}:adj-key-neg`,
    );
    expect(claimedAfterFailure).toHaveLength(0);

    // The same key can be retried with a valid delta.
    const positive = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: 2,
      reason: 'Retour',
      idempotencyKey: 'adj-key-neg',
    });
    expect(positive.status).toBe(200);
    expect((await readBody(positive)).card).toMatchObject({ balance: 2, status: 'active' });

    const audit = db.query<any>(
      `SELECT * FROM audit_logs WHERE business_id = ? AND action = 'loyalty.card.adjusted'`,
      alice.businessId,
    );
    expect(audit.length).toBe(2);
    expect(JSON.parse(audit[0].metadata)).toMatchObject({
      delta: expect.any(Number),
      reason: expect.any(String),
      rewardUnlocked: expect.any(Boolean),
    });

    // Validation errors and cross-tenant 404.
    expect((await api(`/cards/${cardId}/adjust`, 'POST', { delta: 0, reason: 'x' })).status).toBe(400);
    expect((await api(`/cards/${cardId}/adjust`, 'POST', { delta: 1, reason: '' })).status).toBe(400);
    expect((await api(`/cards/${cardId}/adjust`, 'POST', { delta: 1, reason: 'x' }, bob.token)).status).toBe(404);
  });

  it('applies a deferred welcome stamp on the first positive staff adjustment', async () => {
    await api('/program');
    const { code } = await setupPublic({ welcomeStamp: true, targetStamps: 3, creditLimit: 10 });
    const joined = await joinOk(code, { phone: '22123456' });
    expect(joined.card).toMatchObject({
      balance: 0,
      welcomeStampPending: true,
    });

    const adjust = await api(
      `/cards/${joined.card.id}/adjust`,
      'POST',
      { delta: 1, reason: 'Ajustement caisse', idempotencyKey: 'welcome-adjust-1' },
      manager.token,
    );
    expect(adjust.status).toBe(200);
    expect((await readBody(adjust)).card).toMatchObject({
      balance: 2,
      lifetimeStamps: 2,
      status: 'active',
      welcomeStampPending: false,
    });
    const adjustEvent = db.query<any>(
      `SELECT * FROM loyalty_events
       WHERE business_id = ? AND card_id = ? AND type = 'adjust'`,
      alice.businessId,
      joined.card.id,
    )[0];
    expect(adjustEvent.delta).toBe(2);
    expect(JSON.parse(adjustEvent.metadata)).toMatchObject({
      balanceBefore: 0,
      balanceAfter: 2,
      requestedDelta: 1,
      welcomeStampApplied: 1,
    });
    expect(
      db.query<any>(
        'SELECT welcome_stamp_pending FROM loyalty_cards WHERE id = ?',
        joined.card.id,
      )[0].welcome_stamp_pending,
    ).toBe(0);

    // Later adjustments never grant the welcome stamp again.
    const second = await api(
      `/cards/${joined.card.id}/adjust`,
      'POST',
      { delta: 1, reason: 'Retour', idempotencyKey: 'welcome-adjust-2' },
      manager.token,
    );
    expect(second.status).toBe(200);
    expect((await readBody(second)).card).toMatchObject({
      balance: 3,
      lifetimeStamps: 3,
      welcomeStampPending: false,
    });
  });

  it('blocks the manager who manually unlocked a reward from redeeming it themselves', async () => {
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 2, creditLimit: 10 });
    const joined = await joinOk(code);
    const adjust = await api(
      `/cards/${joined.card.id}/adjust`,
      'POST',
      { delta: 2, reason: 'Geste commercial', idempotencyKey: 'unlock-self' },
      manager.token,
    );
    expect(adjust.status).toBe(200);
    const issued = await readBody(
      await publicApi(code, 'redemption', 'POST', { token: joined.token }),
    );
    const self = await api('/redemptions/validate', 'POST', { code: issued.code }, manager.token);
    expect(self.status).toBe(403);
    expect((await readBody(self)).details).toEqual({ reason: 'self_redemption' });

    // Another staff member can still validate the same reward code.
    const validated = await api('/redemptions/validate', 'POST', { code: issued.code }, staff.token);
    expect(validated.status).toBe(200);
    expect((await readBody(validated)).card).toMatchObject({ balance: 0, status: 'active' });
  });

  it('rejects a positive adjustment when the program target was lowered below the current balance without mutating', async () => {
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 5, creditLimit: 10 });
    const { cardId } = await joinAndCredit(code, 0);
    // Simulate a legacy balance above a later-lowered target.
    db.prepare(
      `UPDATE loyalty_cards SET balance = 4, lifetime_stamps = 4 WHERE id = ?`,
    )
      .bind(cardId)
      .run();
    await setProgram({ targetStamps: 3, creditLimit: 10 });

    const adjust = await api(`/cards/${cardId}/adjust`, 'POST', {
      delta: 1,
      reason: 'Trop haut',
      idempotencyKey: 'above-target',
    });
    expect(adjust.status).toBe(409);
    const cardRow = db.query<any>('SELECT * FROM loyalty_cards WHERE id = ?', cardId)[0];
    expect(cardRow.balance).toBe(4);
    expect(cardRow.lifetime_stamps).toBe(4);
    const events = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'adjust'`,
      alice.businessId,
      cardId,
    );
    expect(events).toHaveLength(0);
  });

  it('lists, searches and filters cards, and returns consistent KPIs', async () => {
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 3, creditLimit: 10 });
    const first = await joinAndCredit(code, 3, { firstName: 'Amira Ben Ali', phone: '22123456' });
    const second = await joinAndCredit(code, 1, { firstName: 'Sami Trabelsi', phone: '25123456' });

    const allCards = await readBody(await api('/cards'));
    expect(allCards.cards).toHaveLength(2);
    expect(allCards.cards.map((card: any) => card.firstName).sort()).toEqual(['Amira', 'Sami']);
    expect(allCards.cards[0]).toHaveProperty('phone');
    expect(allCards.cards[0]).toHaveProperty('fullName');

    const query = await readBody(await api('/cards?query=sami'));
    expect(query.cards).toHaveLength(1);
    expect(query.cards[0].firstName).toBe('Sami');
    const byPhone = await readBody(await api('/cards?query=22123456'));
    expect(byPhone.cards).toHaveLength(1);
    expect(byPhone.cards[0].fullName).toBe('Amira Ben Ali');
    const ready = await readBody(await api('/cards?status=reward_ready'));
    expect(ready.cards).toHaveLength(1);
    expect(ready.cards[0].id).toBe(first.cardId);
    const active = await readBody(await api('/cards?status=active'));
    expect(active.cards).toHaveLength(1);
    expect(active.cards[0].id).toBe(second.cardId);
    expect((await api('/cards?status=bogus')).status).toBe(400);
    expect((await api('/cards?limit=0')).status).toBe(400);

    const detail = await readBody(await api(`/cards/${first.cardId}`));
    expect(detail.card.fullName).toBe('Amira Ben Ali');
    expect(detail.card.phone).toBe('+21622123456');
    expect(detail.events.length).toBeGreaterThanOrEqual(4);
    expect(detail.redemptions).toEqual([]);
    expect((await api(`/cards/${first.cardId}`, 'GET', undefined, bob.token)).status).toBe(404);

    // Unlock and redeem one reward to exercise redemption KPIs.
    const token = first.token;
    const issued = await readBody(await publicApi(code, 'redemption', 'POST', { token }));
    await api('/redemptions/validate', 'POST', { code: issued.code });

    const kpis = await readBody(await api('/kpis'));
    expect(kpis.kpis).toMatchObject({
      totalCards: 2,
      activeCards: 2,
      rewardReadyCards: 0,
      lifetimeStamps: 4,
      totalRedemptions: 1,
      pendingRedemptions: 0,
      rewardsUnlocked: 1,
      rewardsExpired: 0,
      rewardsCancelled: 0,
      joinEvents: 2,
      earnEvents: 4,
      // The public page is opened once before the stamp requests (fresh-scan
      // window), which records one scan for the shared device/ip.
      scanCount: 1,
      joinCount: 2,
      rewardedMembers: 1,
      redemptionRate: 100,
    });
    // Cross-tenant KPIs are empty.
    const bobKpis = await readBody(await api('/kpis', 'GET', undefined, bob.token));
    expect(bobKpis.kpis.totalCards).toBe(0);
    expect(bobKpis.kpis.lifetimeStamps).toBe(0);
  });
});

describe('loyalty templates and retention isolation', () => {
  it('seeds 9 loyalty templates, lists/updates/previews them with provider metadata and validates input', async () => {
    await setProgram();

    const list = await api('/templates');
    expect(list.status).toBe(200);
    const templates = (await readBody(list)).templates as any[];
    expect(templates).toHaveLength(9);
    expect(new Set(templates.map((t) => t.key))).toEqual(
      new Set(['loyalty_welcome', 'loyalty_reward_ready', 'loyalty_reward_expiring']),
    );
    const locales = new Set<string>();
    for (const template of templates) {
      expect(template.channel).toBe('manual_whatsapp');
      expect(template.locale).toBeTruthy();
      locales.add(template.locale);
      expect(template.variantKey).toBe('A');
      expect(template.active).toBe(true);
      expect(template.version).toBe(1);
      expect(typeof template.body).toBe('string');
      expect(template.body.length).toBeGreaterThan(20);
      expect(template.body).toContain('{{client_name}}');
      expect(Array.isArray(template.providerVariables)).toBe(true);
      expect(template.providerVariables).toContain('business_name');
    }
    expect([...locales].sort()).toEqual(['ar-TN', 'en', 'fr']);

    const updated = await api('/templates/loyalty_welcome/fr', 'PUT', {
      body: 'Bonjour {{client_name}} chez {{business_name}} : {{balance}}/{{target}} {{unit}} - {{card_url}}',
      providerTemplateName: 'loyalty_welcome_fr_meta',
      providerTemplateLocale: 'fr',
      providerVariables: ['client_name', 'business_name', 'balance', 'target', 'unit', 'card_url'],
    });
    expect(updated.status).toBe(200);
    const updatedBody = await readBody(updated);
    expect(updatedBody.template).toMatchObject({
      key: 'loyalty_welcome',
      locale: 'fr',
      channel: 'manual_whatsapp',
      version: 2,
      providerTemplateName: 'loyalty_welcome_fr_meta',
      providerTemplateLocale: 'fr',
      providerVariables: ['client_name', 'business_name', 'balance', 'target', 'unit', 'card_url'],
      body: 'Bonjour {{client_name}} chez {{business_name}} : {{balance}}/{{target}} {{unit}} - {{card_url}}',
    });

    // Channel-qualified route works too.
    const secondUpdate = await api('/templates/loyalty_reward_ready/manual_whatsapp/en', 'PUT', {
      body: 'Hi {{client_name}}, {{reward_title}} ready until {{expires_date}}.',
      providerTemplateName: 'loyalty_ready_en_meta',
      providerTemplateLocale: 'en_US',
      providerVariables: ['client_name', 'reward_title', 'expires_date'],
    });
    expect(secondUpdate.status).toBe(200);
    expect((await readBody(secondUpdate)).template).toMatchObject({
      key: 'loyalty_reward_ready',
      locale: 'en',
      version: 2,
    });

    expect((await api('/templates/loyalty_welcome/fr', 'PUT', { body: '' })).status).toBe(400);
    expect((await api('/templates/loyalty_welcome/fr', 'PUT', { body: '   ' })).status).toBe(400);
    expect((await api('/templates/winback/fr', 'PUT', { body: 'x' })).status).toBe(400);
    expect((await api('/templates/loyalty_welcome/de', 'PUT', { body: 'x' })).status).toBe(400);
    expect((await api('/templates/loyalty_welcome/sms/fr', 'PUT', { body: 'x' })).status).toBe(400);
    expect(
      (await api('/templates/loyalty_welcome/fr', 'PUT', {
        body: 'x',
        providerVariables: ['not_a_variable'],
      })).status,
    ).toBe(400);
    expect(
      (await api('/templates/loyalty_welcome/fr', 'PUT', {
        body: 'x',
        providerVariables: [],
      })).status,
    ).toBe(400);
    expect(
      (await api('/templates/loyalty_welcome/fr', 'PUT', { body: 'x' }, staff.token)).status,
    ).toBe(403);

    const preview = await api('/templates/preview', 'POST', {
      body: 'Hi {{client_name}} - {{program_name}} {{balance}}/{{target}} {{unit}} {{reward_title}} {{expires_date}} {{card_url}} {{unknown}}',
      locale: 'en',
      sample: {
        clientName: 'Sami',
        balance: 2,
        target: 5,
        rewardTitle: 'Thé offert',
        expiresDate: '2026-04-01',
        cardUrl: 'https://app.example.test/l/DEMO',
      },
    });
    expect(preview.status).toBe(200);
    const previewBody = (await readBody(preview)).preview;
    expect(previewBody.body).toBe(
      'Hi Sami - Carte Café 2/5 tampons Thé offert 2026-04-01 https://app.example.test/l/DEMO ',
    );
    expect(previewBody.characterCount).toBe(previewBody.body.length);
    expect(previewBody.waUrl).toContain('https://wa.me/');
    expect(previewBody.warnings).toEqual(['Unknown placeholder: {{unknown}}']);
    expect((await api('/templates/preview', 'POST', { body: 'x', locale: 'de' })).status).toBe(400);
    expect((await api('/templates/preview', 'POST', { body: 'x', sample: { expiresDate: '2026-02-30' } })).status).toBe(400);
    expect((await api('/templates/preview', 'POST', {})).status).toBe(400);
  });

  it('keeps loyalty templates isolated from legacy winback rows in the same table', async () => {
    await api('/program');

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO retention_templates (
         id, business_id, key, channel, locale, variant_key, body, status, version,
         active, created_at, updated_at
       ) VALUES (?, ?, 'winback', 'manual_whatsapp', 'fr', 'A', ?, 'active', 1, 1, ?, ?)`,
    )
      .bind(crypto.randomUUID(), alice.businessId, 'Salut {{client_name}}', now, now)
      .run();

    const loyaltyList = (await readBody(await api('/templates'))).templates as any[];
    expect(loyaltyList).toHaveLength(9);
    expect(loyaltyList.every((t) => t.key.startsWith('loyalty_'))).toBe(true);

    // Loyalty PUT cannot touch winback rows.
    expect((await api('/templates/winback/fr', 'PUT', { body: 'Nope' })).status).toBe(400);
    const winbackRow = db.query<any>(
      `SELECT body FROM retention_templates WHERE business_id = ? AND key = 'winback' AND locale = 'fr'`,
      alice.businessId,
    )[0];
    expect(winbackRow.body).toBe('Salut {{client_name}}');
  });
});

function statusPayload(
  statuses: Array<{ id: string; status: string; errors?: Array<{ code?: number; message?: string }> }>,
): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { statuses } }] }],
  });
}

function inboundPayload(
  messages: Array<{ id?: string; from?: string; timestamp?: string; type?: string; text?: { body?: string } }>,
): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { messages } }] }],
  });
}

function signedEventRequest(raw: string, secret: string, path = '/api/webhooks/whatsapp'): Request {
  const signature = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return new Request(`https://campaignflow-backend.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body: raw,
  });
}

function stubMetaOk(messageId = 'wamid.loyalty.1') {
  const mock = vi.fn(async () =>
    new Response(JSON.stringify({ messages: [{ id: messageId }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', mock);
  return mock;
}

function metaCall(mock: ReturnType<typeof vi.fn>, index = 0): { url: string; body: any } {
  const call = mock.mock.calls[index] as any[];
  const init = (call?.[1] ?? {}) as RequestInit;
  return { url: String(call?.[0]), body: JSON.parse(String(init?.body ?? '{}')) };
}

describe('loyalty WhatsApp outbox automation', () => {
  it('enqueues welcome only with consent, dispatches with rendered variables and is idempotent', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({ targetStamps: 3, creditLimit: 10 });
    await api('/templates/loyalty_welcome/fr', 'PUT', {
      body: 'Bonjour {{client_name}}',
      providerTemplateName: 'loyalty_welcome_fr_meta',
      providerTemplateLocale: 'fr_FR',
      providerVariables: ['client_name', 'business_name', 'program_name', 'balance', 'target', 'reward_title'],
    });

    // No consent -> no outbox row.
    const noConsent = await joinOk(code, { phone: '22111111' });
    expect(noConsent.token).toBeTruthy();
    const noConsentRows = db.query<any>(
      `SELECT * FROM loyalty_notification_outbox WHERE business_id = ? AND customer_id = ?`,
      alice.businessId,
      db.query<any>(
        'SELECT id FROM retention_customers WHERE business_id = ? AND phone_e164 = ?',
        alice.businessId,
        '+21622111111',
      )[0].id,
    );
    expect(noConsentRows).toHaveLength(0);

    // Consent -> welcome row queued immediately.
    const joined = await joinOk(code, { phone: '22123456', whatsappConsent: true, locale: 'fr' });
    const rows = db.query<any>(
      `SELECT * FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      joined.card.id,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'loyalty_welcome',
      locale: 'fr',
      status: 'queued',
      attempt_count: 0,
      due_at: FIXED_NOW,
    });

    vi.useRealTimers();
    const meta = stubMetaOk('wamid.welcome.1');
    const report = await runLoyaltyNotifications(env, new Date(FIXED_NOW));
    expect(report).toMatchObject({ sent: 1, retried: 0, failed: 0, suppressed: 0, skipped: 0 });
    expect(meta).toHaveBeenCalledTimes(1);
    const call = metaCall(meta);
    expect(call.url).toContain('/111222333444555/messages');
    expect(call.body).toMatchObject({
      to: '+21622123456',
      type: 'template',
      template: {
        name: 'loyalty_welcome_fr_meta',
        language: { code: 'fr_FR' },
      },
    });
    expect(call.body.template.components[0].parameters.map((p: any) => p.text)).toEqual([
      'Amira',
      'Alice Beauty',
      'Carte Café',
      '0',
      '3',
      'Un café offert',
    ]);

    const sentRow = db.query<any>(
      `SELECT * FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      joined.card.id,
    )[0];
    expect(sentRow).toMatchObject({
      status: 'accepted',
      provider_message_id: 'wamid.welcome.1',
      sent_at: FIXED_NOW,
      attempt_count: 1,
    });

    // A second run does not resend.
    const secondReport = await runLoyaltyNotifications(env, new Date(FIXED_NOW));
    expect(secondReport.sent).toBe(0);
    expect(meta).toHaveBeenCalledTimes(1);
  });

  it('falls back to environment template names, skips rows without a template name and honours due_at for reminders', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 30,
    });
    const { token, cardId } = await joinAndCredit(code, 2, {
      phone: '22123456',
      whatsappConsent: true,
    });

    const rows = db.query<any>(
      `SELECT * FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ? ORDER BY kind`,
      alice.businessId,
      cardId,
    );
    expect(rows.map((row) => row.kind)).toEqual([
      'loyalty_reward_expiring',
      'loyalty_reward_ready',
      'loyalty_welcome',
    ]);
    const readyRow = rows.find((row) => row.kind === 'loyalty_reward_ready');
    const expiringRow = rows.find((row) => row.kind === 'loyalty_reward_expiring');
    expect(readyRow.due_at).toBe(FIXED_NOW);
    expect(expiringRow.due_at).toBe('2026-04-06T10:00:00.000Z');
    expect(expiringRow.status).toBe('queued');

    vi.useRealTimers();
    // No provider template name configured anywhere -> skipped, remains queued.
    const meta = stubMetaOk();
    // Only the welcome and reward-ready rows are due now; the expiring
    // reminder is scheduled for later (due_at).
    const skipped = await runLoyaltyNotifications(env, new Date(FIXED_NOW));
    expect(skipped).toMatchObject({ sent: 0, skipped: 2 });
    expect(meta).not.toHaveBeenCalled();
    const skippedRows = db.query<any>(
      `SELECT * FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?
       AND kind IN ('loyalty_welcome', 'loyalty_reward_ready')`,
      alice.businessId,
      cardId,
    );
    expect(skippedRows).toHaveLength(2);
    for (const row of skippedRows) {
      expect(row.status).toBe('queued');
      expect(row.last_error).toBe('template_name_missing');
      expect(row.next_attempt_at).toBe('2026-03-10T11:00:00.000Z');
    }

    // Env fallback works and due_at still gates the expiring reminder. The
    // welcome row keeps skipping (no fallback configured for welcome).
    (env as any).LOYALTY_WHATSAPP_TEMPLATE_READY = 'loyalty_ready_meta';
    (env as any).LOYALTY_WHATSAPP_TEMPLATE_EXPIRING = 'loyalty_expiring_meta';
    const readyRun = await runLoyaltyNotifications(env, new Date('2026-03-10T11:00:01.000Z'));
    expect(readyRun).toMatchObject({ sent: 1, skipped: 1 });
    expect(metaCall(meta, 0).body.template.name).toBe('loyalty_ready_meta');
    const expiringStillQueued = db.query<any>(
      `SELECT status FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ? AND kind = 'loyalty_reward_expiring'`,
      alice.businessId,
      cardId,
    )[0];
    expect(expiringStillQueued.status).toBe('queued');

    const expiringRun = await runLoyaltyNotifications(env, new Date('2026-04-06T10:00:01.000Z'));
    expect(expiringRun).toMatchObject({ sent: 1, skipped: 1 });
    expect(metaCall(meta, 1).body.template.name).toBe('loyalty_expiring_meta');
    expect(metaCall(meta, 1).body.template.components[0].parameters.map((p: any) => p.text)).toEqual([
      'Amira',
      'Alice Beauty',
      'Un café offert',
      '2026-04-09',
    ]);
  });

  it('does not enqueue a separate expiring reminder for short reward expiries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 1,
    });
    const { cardId } = await joinAndCredit(code, 2, {
      phone: '22123456',
      whatsappConsent: true,
    });
    const rows = db.query<any>(
      `SELECT kind FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      cardId,
    );
    expect(rows.map((row) => row.kind)).toEqual(['loyalty_reward_ready', 'loyalty_welcome']);
  });

  it('suppresses notifications for revoked consent/do-not-contact and handles auth failures terminally', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    await api('/templates/loyalty_welcome/fr', 'PUT', {
      body: 'Bonjour {{client_name}}',
      providerTemplateName: 'loyalty_welcome_fr_meta',
      providerTemplateLocale: 'fr',
    });
    const { code } = await setupPublic({ targetStamps: 2, creditLimit: 10 });
    const first = await joinOk(code, { phone: '22123456', whatsappConsent: true });
    const second = await joinOk(code, { phone: '25123456', whatsappConsent: true });

    // Revoke consent for first customer, set do-not-contact for second.
    db.prepare(
      `UPDATE retention_customer_consents SET status = 'revoked'
       WHERE business_id = ? AND customer_id = (SELECT id FROM retention_customers WHERE business_id = ? AND phone_e164 = ?)`,
    )
      .bind(alice.businessId, alice.businessId, '+21622123456')
      .run();
    db.prepare(
      `UPDATE retention_customers SET do_not_contact_at = ?
       WHERE business_id = ? AND phone_e164 = ?`,
    )
      .bind(FIXED_NOW, alice.businessId, '+21625123456')
      .run();

    const meta = stubMetaOk();
    const report = await runLoyaltyNotifications(env, new Date(FIXED_NOW));
    expect(report).toMatchObject({ sent: 0, suppressed: 2 });
    expect(first.card.id).not.toBe(second.card.id);
    expect(meta).not.toHaveBeenCalled();
    const rows = db.query<any>(
      `SELECT customer_id, status, last_error FROM loyalty_notification_outbox
       WHERE business_id = ? ORDER BY last_error`,
      alice.businessId,
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === 'suppressed')).toBe(true);
    expect(rows.map((row) => row.last_error).sort()).toEqual(['consent_revoked', 'do_not_contact']);
    expect(rows.find((r) => r.last_error === 'do_not_contact')).toBeTruthy();

    // A third customer with consent: Meta auth failure is terminal, no retry.
    vi.stubGlobal('fetch', defaultFetchMock);
    const third = await joinOk(code, { phone: '27123456', whatsappConsent: true });
    expect(third.created).toBe(true);
    const authMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid token' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', authMock);
    const authReport = await runLoyaltyNotifications(env, new Date(FIXED_NOW));
    expect(authReport).toMatchObject({ sent: 0, failed: 1, retried: 0 });
    const failedRow = db.query<any>(
      `SELECT status, last_error, failed_at FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      third.card.id,
    )[0];
    expect(failedRow.status).toBe('failed');
    expect(failedRow.last_error).toContain('auth');
    expect(failedRow.failed_at).toBeTruthy();
    expect(first.token).not.toBe(second.token);
  });

  it('records webhook delivery receipts monotonically and suppresses outbox rows on inbound opt-out', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    await api('/templates/loyalty_welcome/fr', 'PUT', {
      body: 'Bonjour {{client_name}}',
      providerTemplateName: 'loyalty_welcome_fr_meta',
      providerTemplateLocale: 'fr',
    });
    const { code } = await setupPublic({ targetStamps: 2, creditLimit: 10 });
    const joined = await joinOk(code, { phone: '22123456', whatsappConsent: true });

    vi.useRealTimers();
    const meta = stubMetaOk('wamid.loyalty.deliver');
    await runLoyaltyNotifications(env, new Date(FIXED_NOW));
    expect(meta).toHaveBeenCalledTimes(1);
    const outboxId = db.query<any>(
      `SELECT id FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      joined.card.id,
    )[0].id as string;

    // Delivered then read keeps delivered; failed after delivered is terminal.
    let response = await handleWebhookRoute(
      signedEventRequest(statusPayload([{ id: 'wamid.loyalty.deliver', status: 'delivered' }]), 'meta-app-secret.test'),
      env,
    );
    expect(response.status).toBe(200);
    let row = db.query<any>('SELECT * FROM loyalty_notification_outbox WHERE id = ?', outboxId)[0];
    expect(row.status).toBe('delivered');
    expect(row.delivered_at).toBeTruthy();
    const deliveredAt = row.delivered_at;

    response = await handleWebhookRoute(
      signedEventRequest(statusPayload([{ id: 'wamid.loyalty.deliver', status: 'read' }]), 'meta-app-secret.test'),
      env,
    );
    expect(response.status).toBe(200);
    row = db.query<any>('SELECT * FROM loyalty_notification_outbox WHERE id = ?', outboxId)[0];
    expect(row.status).toBe('delivered');
    expect(row.delivered_at).toBe(deliveredAt);

    // A queued welcome row for another customer gets suppressed on STOP.
    vi.stubGlobal('fetch', defaultFetchMock);
    const other = await joinOk(code, { phone: '25123456', whatsappConsent: true, locale: 'fr' });
    const queuedBefore = db.query<any>(
      `SELECT status FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      other.card.id,
    )[0];
    expect(queuedBefore.status).toBe('queued');

    const inbound = inboundPayload([
      { id: 'wamid.inbound.1', from: '21625123456', timestamp: '1773136800', type: 'text', text: { body: 'STOP' } },
    ]);
    response = await handleWebhookRoute(signedEventRequest(inbound, 'meta-app-secret.test'), env);
    expect(response.status).toBe(200);
    const otherCustomer = db.query<any>(
      `SELECT id, do_not_contact_at FROM retention_customers WHERE business_id = ? AND phone_e164 = ?`,
      alice.businessId,
      '+21625123456',
    )[0];
    expect(otherCustomer.do_not_contact_at).toBeTruthy();
    const consent = db.query<any>(
      `SELECT status FROM retention_customer_consents WHERE business_id = ? AND customer_id = ?`,
      alice.businessId,
      otherCustomer.id,
    )[0];
    expect(consent.status).toBe('revoked');
    const suppressedRow = db.query<any>(
      `SELECT status, last_error FROM loyalty_notification_outbox WHERE business_id = ? AND card_id = ?`,
      alice.businessId,
      other.card.id,
    )[0];
    expect(suppressedRow).toMatchObject({ status: 'suppressed', last_error: 'opted_out' });

    // Unknown wamid receipt is ignored safely.
    response = await handleWebhookRoute(
      signedEventRequest(statusPayload([{ id: 'wamid.unknown', status: 'delivered' }]), 'meta-app-secret.test'),
      env,
    );
    expect(response.status).toBe(200);
  });
});

describe('loyalty reconcile and retention integration', () => {
  it('reconciles lapsed rewards and codes idempotently and updates KPIs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    await api('/program');
    const { code } = await setupPublic({
      targetStamps: 2,
      creditLimit: 10,
      rewardExpiryDays: 1,
      redemptionTtlMinutes: 5,
    });
    const { token, cardId } = await joinAndCredit(code, 2, { whatsappConsent: false });
    const issued = await readBody(await publicApi(code, 'redemption', 'POST', { token }));

    // After 5 minutes the code expires but the reward is still valid.
    const beforeRewardExpiry = await reconcileLoyalty(env, new Date('2026-03-10T10:06:00.000Z'));
    expect(beforeRewardExpiry).toEqual({ expiredCards: 0, expiredCodes: 1 });
    const codeRow = db.query<any>(
      'SELECT status FROM loyalty_redemptions WHERE business_id = ? AND card_id = ?',
      alice.businessId,
      cardId,
    )[0];
    expect(codeRow.status).toBe('expired');
    expect(db.query<any>('SELECT status FROM loyalty_cards WHERE id = ?', cardId)[0].status).toBe('reward_ready');

    // After the reward expiry the reconciler resets the card and writes an event.
    const afterRewardExpiry = await reconcileLoyalty(env, new Date('2026-03-11T10:00:01.000Z'));
    expect(afterRewardExpiry).toEqual({ expiredCards: 1, expiredCodes: 0 });
    const cardRow = db.query<any>('SELECT * FROM loyalty_cards WHERE id = ?', cardId)[0];
    expect(cardRow).toMatchObject({
      balance: 0,
      lifetime_stamps: 2,
      status: 'active',
      reward_unlocked_at: null,
      reward_expires_at: null,
    });
    expect(
      db.query<any>(
        `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'expire'`,
        alice.businessId,
        cardId,
      ),
    ).toHaveLength(1);

    // Second run is a no-op.
    expect(await reconcileLoyalty(env, new Date('2026-03-11T10:00:02.000Z'))).toEqual({
      expiredCards: 0,
      expiredCodes: 0,
    });
    expect(issued.code).toBeTruthy();
    const kpis = await readBody(await api('/kpis'));
    expect(kpis.kpis.rewardsExpired).toBe(1);
    expect(kpis.kpis.rewardReadyCards).toBe(0);
  });

  it('records a retention visit and opens a win-back cycle when a service is linked', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_NOW));
    const serviceId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO retention_services (
         id, business_id, name, cycle_days, reminder_lead_days,
         default_price_millimes, active, created_at, updated_at
       ) VALUES (?, ?, 'Coupe', 21, 5, 50000, 1, ?, ?)`,
    )
      .bind(serviceId, alice.businessId, FIXED_NOW, FIXED_NOW)
      .run();
    const service = { id: serviceId };

    await api('/program');
    const program = await setProgram({
      retentionServiceId: service.id,
      targetStamps: 8,
      creditLimit: 10,
      creditPeriod: 'day',
    });
    expect(program.retentionServiceId).toBe(service.id);
    const { code } = await setupPublic({
      retentionServiceId: service.id,
      targetStamps: 8,
      creditLimit: 10,
      creditPeriod: 'day',
    });

    const joined = await joinOk(code);
    const first = await credit(code, joined.token, { requestId: 'ret-visit-1' });
    expect(first.response.status).toBe(200);
    const earnEvent = db.query<any>(
      `SELECT * FROM loyalty_events WHERE business_id = ? AND card_id = ? AND type = 'earn'`,
      alice.businessId,
      joined.card.id,
    )[0];

    const joinedCardRow = db.query<any>(
      'SELECT customer_id FROM loyalty_cards WHERE id = ?',
      joined.card.id,
    )[0];
    const visits = db.query<any>(
      `SELECT * FROM retention_visits WHERE business_id = ? AND customer_id = ?`,
      alice.businessId,
      joinedCardRow.customer_id,
    );
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({
      service_id: service.id,
      source: 'api',
      request_id: `loyalty:${earnEvent.id}`,
    });
    expect(visits[0].status).toBe('active');
    expect(visits[0].currency).toBe('TND');

    const cycles = db.query<any>(
      `SELECT * FROM retention_cycles WHERE business_id = ? AND source_visit_id = ?`,
      alice.businessId,
      visits[0].id,
    );
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({
      service_id: service.id,
      status: 'pending',
    });
    const customer = db.query<any>(
      `SELECT next_contact_after FROM retention_customers WHERE business_id = ? AND phone_e164 = ?`,
      alice.businessId,
      '+21622123456',
    )[0];
    expect(customer.next_contact_after).toBe('2026-03-17T10:00:00.000Z');

    // Second stamp next day adds a visit but reuses the open cycle.
    vi.setSystemTime(new Date('2026-03-11T10:00:00.000Z'));
    const second = await credit(code, joined.token, { requestId: 'ret-visit-2' });
    expect(second.response.status).toBe(200);
    const visitsAfter = db.query<any>(
      `SELECT * FROM retention_visits WHERE business_id = ? AND service_id = ?`,
      alice.businessId,
      service.id,
    );
    expect(visitsAfter).toHaveLength(2);
    const cyclesAfter = db.query<any>(
      `SELECT * FROM retention_cycles WHERE business_id = ? AND service_id = ?`,
      alice.businessId,
      service.id,
    );
    expect(cyclesAfter).toHaveLength(1);
  });
});

describe('loyalty operator feature switch', () => {
  it('blocks authenticated and public loyalty routes when the business switch is off', async () => {
    const { code } = await setupPublic();

    db.prepare('UPDATE businesses SET loyalty_enabled = 0 WHERE id = ?')
      .bind(alice.businessId)
      .run();

    const blocked = await api('/program', 'GET');
    expect(blocked.status).toBe(403);
    expectNoStore(blocked);
    const blockedBody = await readBody(blocked);
    expect(blockedBody.message).toContain('disabled by the platform administrator');
    expect(blockedBody.details).toMatchObject({ code: 'loyalty_disabled' });

    const blockedMutation = await api('/program', 'PUT', {
      name: 'Carte Cafe',
      targetStamps: 3,
      creditLimit: 10,
      creditPeriod: 'day',
      rewardTitle: 'Un cafe offert',
      rewardDescription: 'Un cafe gratuit.',
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 10,
    });
    expect(blockedMutation.status).toBe(403);

    const publicConfig = await publicApi(code, null);
    expect(publicConfig.status).toBe(404);
    expectNoStore(publicConfig);
    expect((await readBody(publicConfig)).details).toMatchObject({ code: 'loyalty_disabled' });

    const publicJoin = await join(code);
    expect(publicJoin.response.status).toBe(404);

    db.prepare('UPDATE businesses SET loyalty_enabled = 1 WHERE id = ?')
      .bind(alice.businessId)
      .run();

    const restored = await api('/program', 'GET');
    expect(restored.status).toBe(200);
    const restoredPublic = await publicApi(code, null);
    expect(restoredPublic.status).toBe(200);
  });
});

describe('loyalty migration 0059/0060/0061/0062 parity and additivity', () => {
  it('applies cleanly to a pre-0059 schema, preserves existing data and matches schema.sql DDL', () => {
    const nodeRequire = createRequire(import.meta.url);
    const { DatabaseSync } = nodeRequire('node:sqlite') as {
      DatabaseSync: new (path: string) => {
        exec(sql: string): void;
        prepare(sql: string): {
          get(...params: unknown[]): unknown;
          all(...params: unknown[]): unknown[];
          run(...params: unknown[]): unknown;
        };
        close(): void;
      };
    };
    const here = dirname(fileURLToPath(import.meta.url));
    const schemaPath = resolve(here, '../db/schema.sql');
    const migrationPath = resolve(here, '../../migrations/0059_loyalty.sql');
    const hardeningPath = resolve(here, '../../migrations/0060_loyalty_antifraud.sql');
    const featurePath = resolve(here, '../../migrations/0061_loyalty_feature.sql');
    const posterPhotoPath = resolve(here, '../../migrations/0062_loyalty_poster_photo.sql');
    const schemaSql = readFileSync(schemaPath, 'utf8');
    const migrationSql = readFileSync(migrationPath, 'utf8');
    const hardeningSql = readFileSync(hardeningPath, 'utf8');
    const featureSql = readFileSync(featurePath, 'utf8');
    const posterPhotoSql = readFileSync(posterPhotoPath, 'utf8');
    const marker = '-- QR Loyalty';
    const markerIndex = schemaSql.indexOf(marker);
    expect(markerIndex).toBeGreaterThan(0);
    // Schema.sql already carries the 0061 column: strip it so the migration
    // is exercised against the pre-0061 businesses table.
    const preLoyaltySchema = schemaSql
      .slice(0, markerIndex)
      .replace(/,\r?\n\s*loyalty_enabled INTEGER NOT NULL DEFAULT 1/, '');

    const migrated = new DatabaseSync(':memory:');
    migrated.exec(preLoyaltySchema);
    migrated.exec(migrationSql);
    // Seed data before 0060 so additive hardening is verified against rows.
    const now = new Date().toISOString();
    migrated
      .prepare(
        `INSERT INTO businesses (id, name, slug, timezone, created_at, updated_at)
         VALUES ('biz-1', 'Shop', 'shop', 'UTC', ?, ?)`,
      )
      .run(now, now);
    migrated
      .prepare(
        `INSERT INTO retention_customers (id, business_id, full_name, phone_e164, created_at, updated_at)
         VALUES ('cust-1', 'biz-1', 'Amira', '+21622123456', ?, ?)`,
      )
      .run(now, now);
    migrated
      .prepare(
        `INSERT INTO loyalty_qr_codes (
           id, business_id, public_code, label, location, active, scan_count,
           join_count, created_at, updated_at
         ) VALUES ('qr-1', 'biz-1', 'PUBLICCODE', 'Comptoir', 'Entrée', 1, 4, 2, ?, ?)`,
      )
      .run(now, now);
    migrated
      .prepare(
        `INSERT INTO loyalty_cards (
           id, business_id, customer_id, balance, lifetime_stamps, status,
           credit_period_key, credit_period_count, created_at, updated_at
         ) VALUES ('card-1', 'biz-1', 'cust-1', 2, 5, 'active', '2026-03-10', 1, ?, ?)`,
      )
      .run(now, now);

    migrated.exec(hardeningSql);
    migrated.exec(featureSql);
    migrated.exec(posterPhotoSql);
    // Existing data survives and new columns take safe defaults.
    expect(
      migrated
        .prepare('SELECT loyalty_enabled FROM businesses WHERE id = ?')
        .get('biz-1'),
    ).toEqual({ loyalty_enabled: 1 });
    expect(
      migrated
        .prepare(`SELECT value FROM platform_settings WHERE key = 'loyalty_enabled'`)
        .get(),
    ).toEqual({ value: '1' });
    expect(
      migrated.prepare('SELECT full_name FROM retention_customers WHERE id = ?').get('cust-1'),
    ).toMatchObject({ full_name: 'Amira' });
    expect(
      migrated
        .prepare('SELECT latitude, longitude, radius_m, scan_count FROM loyalty_qr_codes WHERE id = ?')
        .get('qr-1'),
    ).toEqual({ latitude: null, longitude: null, radius_m: 150, scan_count: 4 });
    expect(
      migrated
        .prepare(
          'SELECT balance, lifetime_stamps, welcome_stamp_pending FROM loyalty_cards WHERE id = ?',
        )
        .get('card-1'),
    ).toEqual({ balance: 2, lifetime_stamps: 5, welcome_stamp_pending: 0 });
    migrated.exec(migrationSql); // idempotent re-apply of 0059

    const full = new DatabaseSync(':memory:');
    full.exec(schemaSql);

    const businessesColumns = (handle: any) =>
      handle
        .prepare('PRAGMA table_info(businesses)')
        .all()
        .map((col: any) => `${col.name}:${col.type}:${col.notnull}:${col.dflt_value ?? ''}`);
    expect(businessesColumns(migrated)).toEqual(businessesColumns(full));

    const objectSql = (handle: any, filter: 'loyalty' | 'all') => {
      const where =
        filter === 'loyalty'
          ? `WHERE name LIKE 'loyalty_%' OR tbl_name LIKE 'loyalty_%'`
          : '';
      return handle
        .prepare(`SELECT type, name, tbl_name FROM sqlite_master ${where} ORDER BY type, name`)
        .all();
    };
    const migrationNames = objectSql(migrated, 'loyalty') as any[];
    const schemaNames = objectSql(full, 'loyalty') as any[];
    expect(migrationNames.length).toBeGreaterThan(15);
    expect(schemaNames).toEqual(migrationNames);

    const tableNames = (migrationNames as any[])
      .filter((row) => row.type === 'table')
      .map((row) => row.name) as string[];
    expect(tableNames).toEqual([
      'loyalty_card_sessions',
      'loyalty_cards',
      'loyalty_events',
      'loyalty_notification_outbox',
      'loyalty_otp_challenges',
      'loyalty_poster_photos',
      'loyalty_programs',
      'loyalty_qr_codes',
      'loyalty_redemptions',
    ]);
    for (const table of tableNames) {
      const migratedColumns = migrated
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((col: any) => `${col.name}:${col.type}:${col.notnull}:${col.dflt_value ?? ''}`);
      const schemaColumns = full
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((col: any) => `${col.name}:${col.type}:${col.notnull}:${col.dflt_value ?? ''}`);
      expect(migratedColumns, table).toEqual(schemaColumns);
      const migratedFks = migrated
        .prepare(`PRAGMA foreign_key_list(${table})`)
        .all()
        .map((fk: any) => `${fk.from}->${fk.table}.${fk.to}`);
      const schemaFks = full
        .prepare(`PRAGMA foreign_key_list(${table})`)
        .all()
        .map((fk: any) => `${fk.from}->${fk.table}.${fk.to}`);
      expect(migratedFks.sort(), table).toEqual(schemaFks.sort());
    }

    // Partial unique index for one issued redemption per card exists in both.
    const issuedIndex = (migrated as any)
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_loyalty_redemptions_one_issued_per_card'`,
      )
      .get() as any;
    expect(issuedIndex.sql).toContain('WHERE status = \'issued\'');

    migrated.close();
    full.close();
  });
});
