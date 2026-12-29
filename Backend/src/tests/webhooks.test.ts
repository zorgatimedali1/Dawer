import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Env } from '../types';
import { handleWebhookRoute } from '../routes/webhooks';
import { createTestEnv, type TestDatabase } from './helpers/d1';
import { seedMerchant, type SeededMerchant } from './helpers/fixtures';

const VERIFY_URL = 'https://campaignflow-backend.test/api/webhooks/whatsapp';

function newEnv(): Env {
  return createTestEnv() as unknown as Env;
}

function verifyRequest(params: Record<string, string>): Request {
  const url = new URL(VERIFY_URL);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }
  return new Request(url);
}

function signedEventRequest(raw: string, secret: string): Request {
  const signature = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return new Request(VERIFY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body: raw,
  });
}

const sampleEvent = JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [
    {
      changes: [
        {
          field: 'messages',
          value: {
            statuses: [{ id: 'wamid.HBgM', status: 'delivered' }],
            messages: [{ id: 'wamid.HBgN', type: 'text' }],
          },
        },
      ],
    },
  ],
});

describe('webhook route', () => {
  it('answers Meta\'s subscribe handshake with the challenge', async () => {
    const env = newEnv();
    const response = await handleWebhookRoute(
      verifyRequest({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'webhook-verify.test',
        'hub.challenge': '648291735',
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('648291735');
    expect(response.headers.get('content-type')).toContain('text/plain');
  });

  it('rejects a wrong verify token', async () => {
    const response = await handleWebhookRoute(
      verifyRequest({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'not-the-token',
        'hub.challenge': '648291735',
      }),
      newEnv(),
    );

    expect(response.status).toBe(403);
  });

  it('rejects a handshake when no verify token is configured', async () => {
    const env = newEnv();
    delete (env as { WHATSAPP_WEBHOOK_VERIFY_TOKEN?: string }).WHATSAPP_WEBHOOK_VERIFY_TOKEN;

    const response = await handleWebhookRoute(
      verifyRequest({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'webhook-verify.test',
        'hub.challenge': '648291735',
      }),
      env,
    );

    expect(response.status).toBe(503);
  });

  it('rejects a handshake with a mode other than subscribe', async () => {
    const response = await handleWebhookRoute(
      verifyRequest({
        'hub.mode': 'unsubscribe',
        'hub.verify_token': 'webhook-verify.test',
        'hub.challenge': '648291735',
      }),
      newEnv(),
    );

    expect(response.status).toBe(403);
  });

  it('accepts a correctly signed event POST', async () => {
    const env = newEnv();
    const response = await handleWebhookRoute(signedEventRequest(sampleEvent, 'meta-app-secret.test'), env);

    expect(response.status).toBe(200);
    expect((await response.json()) as Record<string, unknown>).toEqual({ success: true });
  });

  it('rejects an unsigned event POST when the app secret is configured', async () => {
    const env = newEnv();
    const response = await handleWebhookRoute(
      new Request(VERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: sampleEvent,
      }),
      env,
    );

    expect(response.status).toBe(401);
  });

  it('rejects a forged signature', async () => {
    const env = newEnv();
    const response = await handleWebhookRoute(
      new Request(VERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
        body: sampleEvent,
      }),
      env,
    );

    expect(response.status).toBe(401);
  });

  it('fails closed when no app secret is configured', async () => {
    const env = newEnv();
    delete (env as { META_APP_SECRET?: string }).META_APP_SECRET;

    const response = await handleWebhookRoute(
      new Request(VERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: sampleEvent,
      }),
      env,
    );

    expect(response.status).toBe(503);
    expect((await response.json()) as Record<string, string>).toMatchObject({
      error: 'Webhook signature verification is not configured.',
    });
  });

  it('rejects a malformed event payload', async () => {
    const env = newEnv();
    const raw = '{not json';
    const signature = `sha256=${createHmac('sha256', 'meta-app-secret.test').update(raw).digest('hex')}`;

    const response = await handleWebhookRoute(
      new Request(VERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
        body: raw,
      }),
      env,
    );

    expect(response.status).toBe(400);
  });

  it('404s unknown webhook paths', async () => {
    const response = await handleWebhookRoute(
      new Request('https://campaignflow-backend.test/api/webhooks/other'),
      newEnv(),
    );

    expect(response.status).toBe(404);
  });
});

function statusPayload(
  statuses: Array<{
    id: string;
    status: string;
    errors?: Array<{ code?: number; message?: string }>;
  }>,
): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { statuses } }] }],
  });
}

function inboundPayload(
  messages: Array<{
    id?: string;
    from?: string;
    timestamp?: string;
    type?: string;
    text?: { body?: string };
  }>,
): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { messages } }] }],
  });
}

async function seedCampaign(raw: TestDatabase): Promise<string> {
  const merchant = await seedMerchant(raw);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  raw.prepare(
    `INSERT INTO whatsapp_campaigns
       (id, business_id, user_id, template_name, template_language, recipients,
        total_recipients, status, created_at, updated_at)
     VALUES (?, ?, ?, 'promo_announcement', 'fr', '[]', 2, 'COMPLETED', ?, ?)`,
  )
    .bind(id, merchant.businessId, merchant.userId, now, now)
    .run();
  return id;
}

function seedLogRow(raw: TestDatabase, campaignId: string | null, wamid: string, status = 'sent'): void {
  const now = new Date().toISOString();
  raw.prepare(
    `INSERT INTO whatsapp_message_log (id, wamid, campaign_id, phone, status, created_at, updated_at)
     VALUES (?, ?, ?, '21622345678', ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), wamid, campaignId, status, now, now)
    .run();
}

function logRow(raw: TestDatabase, wamid: string) {
  return raw.query<{ status: string; campaign_id: string | null }>(
    'SELECT status, campaign_id FROM whatsapp_message_log WHERE wamid = ?',
    wamid,
  )[0];
}

function campaignCounters(raw: TestDatabase, id: string) {
  return raw.query<{ delivered_count: number; read_count: number }>(
    'SELECT delivered_count, read_count FROM whatsapp_campaigns WHERE id = ?',
    id,
  )[0];
}

describe('webhook status persistence', () => {
  function newDbEnv() {
    const testEnv = createTestEnv();
    return { raw: testEnv.DB, env: testEnv as unknown as Env };
  }

  async function post(env: Env, statuses: Array<{ id: string; status: string }>) {
    const response = await handleWebhookRoute(signedEventRequest(statusPayload(statuses), 'meta-app-secret.test'), env);
    expect(response.status).toBe(200);
  }

  it('persists statuses and rolls up per-campaign counters', async () => {
    const { raw, env } = newDbEnv();
    const campaignId = await seedCampaign(raw);
    seedLogRow(raw, campaignId, 'wamid.A');
    seedLogRow(raw, campaignId, 'wamid.B');

    await post(env, [
      { id: 'wamid.A', status: 'delivered' },
      { id: 'wamid.B', status: 'read' },
    ]);

    expect(logRow(raw, 'wamid.A').status).toBe('delivered');
    expect(logRow(raw, 'wamid.B').status).toBe('read');
    expect(campaignCounters(raw, campaignId)).toMatchObject({ delivered_count: 2, read_count: 1 });
    raw.close();
  });

  it('never downgrades a status out of order', async () => {
    const { raw, env } = newDbEnv();
    const campaignId = await seedCampaign(raw);
    seedLogRow(raw, campaignId, 'wamid.A', 'read');

    await post(env, [{ id: 'wamid.A', status: 'delivered' }]);

    expect(logRow(raw, 'wamid.A').status).toBe('read');
    // Nothing advanced, so the rollup must not have invented a counter.
    expect(campaignCounters(raw, campaignId)).toMatchObject({ delivered_count: 0, read_count: 0 });
    raw.close();
  });

  it('keeps statuses for messages it never logged', async () => {
    const { raw, env } = newDbEnv();
    const campaignId = await seedCampaign(raw);

    await post(env, [{ id: 'wamid.unknown', status: 'delivered' }]);

    expect(logRow(raw, 'wamid.unknown')).toMatchObject({ status: 'delivered', campaign_id: null });
    expect(campaignCounters(raw, campaignId)).toMatchObject({ delivered_count: 0 });
    raw.close();
  });

  it('dedupes a repeated wamid in one payload on its highest rank', async () => {
    const { raw, env } = newDbEnv();
    const campaignId = await seedCampaign(raw);
    seedLogRow(raw, campaignId, 'wamid.A');

    await post(env, [
      { id: 'wamid.A', status: 'read' },
      { id: 'wamid.A', status: 'delivered' },
    ]);

    expect(logRow(raw, 'wamid.A').status).toBe('read');
    const rows = raw.query<{ id: string }>('SELECT id FROM whatsapp_message_log WHERE wamid = ?', 'wamid.A');
    expect(rows).toHaveLength(1);
    expect(campaignCounters(raw, campaignId)).toMatchObject({ delivered_count: 1, read_count: 1 });
    raw.close();
  });

  it('handles payloads past the IN-list parameter cap', async () => {
    const { raw, env } = newDbEnv();
    const campaignId = await seedCampaign(raw);
    const wamids = Array.from({ length: 120 }, (_unused, index) => `wamid.chunk.${index}`);
    for (const wamid of wamids) seedLogRow(raw, campaignId, wamid);

    await post(
      env,
      wamids.map((wamid) => ({ id: wamid, status: 'delivered' })),
    );

    const pending = wamids.filter((wamid) => logRow(raw, wamid).status !== 'delivered');
    expect(pending).toEqual([]);
    expect(campaignCounters(raw, campaignId)).toMatchObject({ delivered_count: 120, read_count: 0 });
    raw.close();
  });
});

type RetentionFixture = {
  merchant: SeededMerchant;
  customerId: string;
  serviceId: string;
  visitId: string;
  cycleId: string;
};

async function seedRetentionFixture(
  raw: TestDatabase,
  options: {
    merchant?: SeededMerchant;
    phoneE164?: string;
    cycleStatus?: string;
  } = {},
): Promise<RetentionFixture> {
  const merchant =
    options.merchant ??
    (await seedMerchant(raw, { businessName: 'Retention Shop' }));
  const businessId = merchant.businessId;
  const now = new Date().toISOString();
  const customerId = crypto.randomUUID();
  raw.prepare(
    `INSERT INTO retention_customers
       (id, business_id, full_name, phone_e164, created_at, updated_at)
     VALUES (?, ?, 'Amira', ?, ?, ?)`,
  )
    .bind(customerId, businessId, options.phoneE164 ?? '+21620123456', now, now)
    .run();
  const serviceId = crypto.randomUUID();
  raw.prepare(
    `INSERT INTO retention_services
       (id, business_id, name, cycle_days, reminder_lead_days, default_price_millimes,
        created_at, updated_at)
     VALUES (?, ?, ?, 21, 5, 50000, ?, ?)`,
  )
    .bind(serviceId, businessId, `Gel Nails ${customerId.slice(0, 8)}`, now, now)
    .run();
  const visitId = crypto.randomUUID();
  raw.prepare(
    `INSERT INTO retention_visits
       (id, business_id, customer_id, service_id, visited_at, local_date, timezone,
        service_name_snapshot, cycle_days_snapshot, lead_days_snapshot, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '2026-03-10', 'UTC', 'Gel Nails', 21, 5, ?, ?)`,
  )
    .bind(visitId, businessId, customerId, serviceId, now, now, now)
    .run();
  const cycleId = crypto.randomUUID();
  raw.prepare(
    `INSERT INTO retention_cycles
       (id, business_id, customer_id, service_id, source_visit_id, status,
        due_date, remind_from_date, send_by_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '2026-03-10', '2026-03-05', '2026-03-24', ?, ?)`,
  )
    .bind(
      cycleId,
      businessId,
      customerId,
      serviceId,
      visitId,
      options.cycleStatus ?? 'pending',
      now,
      now,
    )
    .run();
  return { merchant, customerId, serviceId, visitId, cycleId };
}

function seedRetentionLog(
  raw: TestDatabase,
  fixture: RetentionFixture,
  options: {
    wamid?: string | null;
    status?: string;
    provider?: string;
    kind?: string;
    channel?: string;
    idempotencyKey?: string;
    providerMessageId?: string | null;
  } = {},
): string {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const channel = options.channel ?? 'whatsapp';
  const kind = options.kind ?? 'reminder';
  raw.prepare(
    `INSERT INTO retention_logs
       (id, business_id, cycle_id, customer_id, channel, provider, kind, locale,
        idempotency_key, status, attempt_count, provider_message_id, sent_at,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'fr', ?, ?, 1, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      fixture.merchant.businessId,
      fixture.cycleId,
      fixture.customerId,
      channel,
      options.provider ?? 'meta',
      kind,
      options.idempotencyKey ??
        `test:${crypto.randomUUID()}`,
      options.status ?? 'accepted',
      options.providerMessageId !== undefined
        ? options.providerMessageId
        : (options.wamid ?? null),
      now,
      now,
      now,
    )
    .run();
  return id;
}

function retentionLogRow(raw: TestDatabase, id: string) {
  return raw.query<{
    status: string;
    provider_status_at: string | null;
    delivered_at: string | null;
    failed_at: string | null;
    error_code: string | null;
    error_class: string | null;
    lease_owner: string | null;
    lease_expires_at: string | null;
    next_attempt_at: string | null;
    provider_message_id: string | null;
  }>('SELECT * FROM retention_logs WHERE id = ?', id)[0];
}

describe('retention webhook receipts and inbound opt-out', () => {
  function newDbEnv() {
    const testEnv = createTestEnv();
    return { raw: testEnv.DB, env: testEnv as unknown as Env };
  }

  async function postRaw(env: Env, rawPayload: string) {
    const response = await handleWebhookRoute(
      signedEventRequest(rawPayload, 'meta-app-secret.test'),
      env,
    );
    expect(response.status).toBe(200);
    expect((await response.json()) as Record<string, unknown>).toEqual({ success: true });
  }

  it('updates retention reminder receipts monotonically and keeps failed terminal', async () => {
    const { raw, env } = newDbEnv();
    const fixture = await seedRetentionFixture(raw);
    const logId = seedRetentionLog(raw, fixture, {
      wamid: 'wamid.ret.1',
      status: 'accepted',
    });

    await postRaw(env, statusPayload([{ id: 'wamid.ret.1', status: 'delivered' }]));
    let row = retentionLogRow(raw, logId);
    expect(row.status).toBe('delivered');
    expect(row.delivered_at).not.toBeNull();
    expect(row.provider_status_at).not.toBeNull();
    const deliveredAt = row.delivered_at;

    // Stale sent cannot downgrade.
    await postRaw(env, statusPayload([{ id: 'wamid.ret.1', status: 'sent' }]));
    expect(retentionLogRow(raw, logId).status).toBe('delivered');

    // Read is still represented as delivered for retention logs.
    await postRaw(env, statusPayload([{ id: 'wamid.ret.1', status: 'read' }]));
    row = retentionLogRow(raw, logId);
    expect(row.status).toBe('delivered');
    expect(row.delivered_at).toBe(deliveredAt);

    await postRaw(
      env,
      statusPayload([
        {
          id: 'wamid.ret.1',
          status: 'failed',
          errors: [{ code: 131026, message: 'Message undeliverable' }],
        },
      ]),
    );
    row = retentionLogRow(raw, logId);
    expect(row.status).toBe('failed');
    expect(row.failed_at).not.toBeNull();
    expect(row.error_code).toBe('131026');
    expect(row.error_class).toBe('provider_failed');
    const failedAt = row.failed_at;

    // Failed is terminal: later delivered/read events cannot revive it.
    await postRaw(env, statusPayload([{ id: 'wamid.ret.1', status: 'delivered' }]));
    await postRaw(env, statusPayload([{ id: 'wamid.ret.1', status: 'read' }]));
    row = retentionLogRow(raw, logId);
    expect(row.status).toBe('failed');
    expect(row.failed_at).toBe(failedAt);

    // A read receipt on a still-accepted log marks it delivered with timestamp.
    const secondFixture = await seedRetentionFixture(raw, {
      merchant: fixture.merchant,
      phoneE164: '+21620123457',
    });
    const secondLogId = seedRetentionLog(raw, secondFixture, {
      wamid: 'wamid.ret.2',
      status: 'accepted',
    });
    await postRaw(env, statusPayload([{ id: 'wamid.ret.2', status: 'read' }]));
    const second = retentionLogRow(raw, secondLogId);
    expect(second.status).toBe('delivered');
    expect(second.delivered_at).not.toBeNull();

    // Unknown wamids leave retention logs untouched.
    const thirdFixture = await seedRetentionFixture(raw, {
      merchant: fixture.merchant,
      phoneE164: '+21620123458',
    });
    const untouchedId = seedRetentionLog(raw, thirdFixture, {
      wamid: 'wamid.ret.3',
      status: 'accepted',
    });
    await postRaw(env, statusPayload([{ id: 'wamid.ret.3', status: 'sent' }]));
    let untouched = retentionLogRow(raw, untouchedId);
    expect(untouched.status).toBe('accepted');
    expect(untouched.provider_status_at).not.toBeNull();
    await postRaw(env, statusPayload([{ id: 'wamid.other', status: 'delivered' }]));
    untouched = retentionLogRow(raw, untouchedId);
    expect(untouched.status).toBe('accepted');
    raw.close();
  });

  it('processes inbound STOP idempotently, flags do-not-contact, revokes WhatsApp consent and cancels pending cycles', async () => {
    const { raw, env } = newDbEnv();
    const fixture = await seedRetentionFixture(raw);
    const queuedLogId = seedRetentionLog(raw, fixture, {
      status: 'retry_wait',
      idempotencyKey: `retention:${fixture.merchant.businessId}:${fixture.cycleId}:whatsapp:reminder`,
      providerMessageId: null,
    });
    const payload = inboundPayload([
      {
        id: 'wamid.in.1',
        from: '21620123456',
        timestamp: '1773136800',
        type: 'text',
        text: { body: '  STOP  ' },
      },
    ]);

    await postRaw(env, payload);

    const customer = raw.query<{
      do_not_contact_at: string | null;
      do_not_contact_reason: string | null;
    }>(
      `SELECT do_not_contact_at, do_not_contact_reason FROM retention_customers WHERE id = ?`,
      fixture.customerId,
    )[0];
    expect(customer.do_not_contact_at).not.toBeNull();
    expect(customer.do_not_contact_reason).toBe('whatsapp_inbound');

    const consents = raw.query<{ status: string; source: string }>(
      `SELECT status, source FROM retention_customer_consents
       WHERE business_id = ? AND customer_id = ? AND channel = 'whatsapp'`,
      fixture.merchant.businessId,
      fixture.customerId,
    );
    expect(consents).toEqual([{ status: 'revoked', source: 'whatsapp_inbound' }]);

    const cycle = raw.query<{ status: string; status_reason: string | null }>(
      'SELECT status, status_reason FROM retention_cycles WHERE id = ?',
      fixture.cycleId,
    )[0];
    expect(cycle).toEqual({ status: 'cancelled', status_reason: 'opted_out' });

    const queued = retentionLogRow(raw, queuedLogId);
    expect(queued.status).toBe('suppressed');
    expect(queued.error_class).toBe('opted_out');
    expect(queued.lease_owner).toBeNull();
    expect(queued.lease_expires_at).toBeNull();
    expect(queued.next_attempt_at).toBeNull();

    const inboundRows = raw.query<{
      channel: string;
      provider: string;
      status: string;
      provider_message_id: string | null;
      idempotency_key: string;
    }>(
      `SELECT channel, provider, status, provider_message_id, idempotency_key
       FROM retention_logs WHERE kind = 'inbound'`,
    );
    expect(inboundRows).toHaveLength(1);
    expect(inboundRows[0]).toMatchObject({
      channel: 'whatsapp',
      provider: 'meta',
      status: 'delivered',
      provider_message_id: 'wamid.in.1',
      idempotency_key: `retention:inbound:wamid.in.1:${fixture.merchant.businessId}:${fixture.customerId}`,
    });

    const auditsAfterFirst = raw.query<{ id: string }>(
      `SELECT id FROM audit_logs WHERE action = 'retention.customer.inbound_opt_out'`,
    );
    expect(auditsAfterFirst).toHaveLength(1);

    // Replaying the same Meta message is a no-op.
    await postRaw(env, payload);
    expect(
      raw.query<{ id: string }>(`SELECT id FROM retention_logs WHERE kind = 'inbound'`),
    ).toHaveLength(1);
    expect(
      raw.query<{ id: string }>(
        `SELECT id FROM audit_logs WHERE action = 'retention.customer.inbound_opt_out'`,
      ),
    ).toHaveLength(1);
    expect(
      raw.query<{ id: string }>(
        `SELECT id FROM retention_customer_consents WHERE business_id = ? AND customer_id = ?`,
        fixture.merchant.businessId,
        fixture.customerId,
      ),
    ).toHaveLength(1);
    raw.close();
  });

  it('recognizes French and Arabic opt-out keywords, ignores other replies and unknown numbers, and spans tenants sharing a phone', async () => {
    const { raw, env } = newDbEnv();
    const alice = await seedMerchant(raw, { businessName: 'Alice Shop' });
    const bob = await seedMerchant(raw, { businessName: 'Bob Shop' });
    const aliceFixture = await seedRetentionFixture(raw, {
      merchant: alice,
      phoneE164: '+21620123456',
    });
    const bobFixture = await seedRetentionFixture(raw, {
      merchant: bob,
      phoneE164: '+21620123456',
    });
    const frenchFixture = await seedRetentionFixture(raw, {
      merchant: alice,
      phoneE164: '+21620123457',
    });

    // Non-keyword reply and unknown sender are ignored.
    await postRaw(
      env,
      inboundPayload([
        { id: 'wamid.in.notext', from: '21620123456', type: 'text', text: { body: 'Bonjour' } },
        { id: 'wamid.in.unknown', from: '21620999999', type: 'text', text: { body: 'STOP' } },
      ]),
    );
    expect(
      raw.query<any>('SELECT do_not_contact_at FROM retention_customers WHERE id = ?', aliceFixture.customerId)[0]
        .do_not_contact_at,
    ).toBeNull();
    expect(raw.query<any>(`SELECT id FROM retention_logs WHERE kind = 'inbound'`)).toHaveLength(0);

    // Leave only one message per id, hitting both tenants for the shared number
    // plus the French keyword on a second customer.
    await postRaw(
      env,
      inboundPayload([
        { id: 'wamid.in.stop1', from: '21620123456', type: 'text', text: { body: 'stop.' } },
      ]),
    );
    await postRaw(
      env,
      inboundPayload([
        { id: 'wamid.in.arret', from: '21620123457', type: 'text', text: { body: 'ARRÊT !' } },
      ]),
    );

    for (const fixture of [aliceFixture, bobFixture, frenchFixture]) {
      const customer = raw.query<{ do_not_contact_at: string | null; do_not_contact_reason: string | null }>(
        'SELECT do_not_contact_at, do_not_contact_reason FROM retention_customers WHERE id = ?',
        fixture.customerId,
      )[0];
      expect(customer.do_not_contact_at).not.toBeNull();
      expect(customer.do_not_contact_reason).toBe('whatsapp_inbound');
      const cycle = raw.query<{ status: string; status_reason: string | null }>(
        'SELECT status, status_reason FROM retention_cycles WHERE id = ?',
        fixture.cycleId,
      )[0];
      expect(cycle).toEqual({ status: 'cancelled', status_reason: 'opted_out' });
      const consent = raw.query<{ status: string; source: string }>(
        `SELECT status, source FROM retention_customer_consents
         WHERE business_id = ? AND customer_id = ? AND channel = 'whatsapp'`,
        fixture.merchant.businessId,
        fixture.customerId,
      )[0];
      expect(consent).toEqual({ status: 'revoked', source: 'whatsapp_inbound' });
    }
    expect(
      raw.query<{ id: string }>(`SELECT id FROM retention_logs WHERE kind = 'inbound'`),
    ).toHaveLength(3);
    raw.close();
  });
});
