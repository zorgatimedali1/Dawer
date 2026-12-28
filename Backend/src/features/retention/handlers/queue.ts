import type { Env } from '../../../types';
import type { TenantContext } from '../http/context';
import { ApiError, ok, parseLimit } from '../http/response';
import type { Locale, TemplateRow } from '../data/types';
import { computeBlocker, computeDueState } from '../domain/cycles';
import { todayInTimezone } from '../domain/dates';
import { buildWhatsAppUrl } from '../domain/phone';
import {
  buildTemplateVariables,
  renderTemplate,
  resolveTemplateForLocales,
} from '../domain/templates';

type QueueView = 'open' | 'closed' | 'all';

type QueueRow = {
  id: string;
  customer_id: string;
  customer_name: string;
  phone: string;
  customer_locale: Locale;
  do_not_contact_at: string | null;
  next_contact_after: string | null;
  customer_status: string;
  service_id: string;
  service_name: string;
  visited_at: string;
  local_date: string;
  amount_millimes: number;
  refunded_millimes: number;
  due_date: string;
  remind_from_date: string;
  send_by_date: string;
  status: string;
  status_reason: string | null;
  first_sent_at: string | null;
  contacted_channel: string | null;
  converted_at: string | null;
  conversion_type: string | null;
  recovered_amount_millimes: number;
  log_id: string | null;
  log_status: string | null;
  log_opened_at: string | null;
  log_confirmed_at: string | null;
};

function parseView(raw: string | null): QueueView {
  if (raw === null || raw === '') return 'open';
  if (raw === 'open' || raw === 'closed' || raw === 'all') return raw;
  throw new ApiError(400, 'view must be one of open, closed, all.', { field: 'view' });
}

function viewClause(view: QueueView): string {
  if (view === 'open') return ` AND c.status IN ('pending', 'sent')`;
  if (view === 'closed') return ` AND c.status NOT IN ('pending', 'sent')`;
  return '';
}

export async function handleQueue(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const view = parseView(url.searchParams.get('view'));
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);

  const nowMs = Date.now();
  const nowDate = new Date(nowMs);
  const today = todayInTimezone(context.settings.timezone, nowDate);
  const enabled = Number(context.settings.enabled) === 1;

  const [templatesResult, countRow, rowsResult] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM retention_templates
       WHERE business_id = ? AND key = 'winback' AND channel = 'manual_whatsapp' AND active = 1
       ORDER BY variant_key ASC, version DESC`,
    )
      .bind(context.businessId)
      .all<TemplateRow>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total FROM retention_cycles c
       WHERE c.business_id = ?${viewClause(view)}`,
    )
      .bind(context.businessId)
      .first<{ total: number }>(),
    env.DB.prepare(
      `SELECT
         c.id AS id,
         c.customer_id AS customer_id,
         cu.full_name AS customer_name,
         cu.phone_e164 AS phone,
         cu.preferred_locale AS customer_locale,
         cu.do_not_contact_at AS do_not_contact_at,
         cu.next_contact_after AS next_contact_after,
         cu.status AS customer_status,
         c.service_id AS service_id,
         v.service_name_snapshot AS service_name,
         v.visited_at AS visited_at,
         v.local_date AS local_date,
         v.amount_millimes AS amount_millimes,
         v.refunded_millimes AS refunded_millimes,
         c.due_date AS due_date,
         c.remind_from_date AS remind_from_date,
         c.send_by_date AS send_by_date,
         c.status AS status,
         c.status_reason AS status_reason,
         c.first_sent_at AS first_sent_at,
         c.contacted_channel AS contacted_channel,
         c.converted_at AS converted_at,
         c.conversion_type AS conversion_type,
         c.recovered_amount_millimes AS recovered_amount_millimes,
         l.id AS log_id,
         l.status AS log_status,
         l.opened_at AS log_opened_at,
         l.confirmed_at AS log_confirmed_at
       FROM retention_cycles c
       INNER JOIN retention_customers cu
         ON cu.business_id = c.business_id AND cu.id = c.customer_id
       INNER JOIN retention_visits v
         ON v.business_id = c.business_id AND v.id = c.source_visit_id
       LEFT JOIN retention_logs l
         ON l.business_id = c.business_id AND l.cycle_id = c.id
        AND l.channel = 'manual_whatsapp' AND l.kind = 'reminder'
       WHERE c.business_id = ?${viewClause(view)}
       ORDER BY
         CASE WHEN c.status = 'pending' THEN 0 ELSE 1 END ASC,
         CASE WHEN c.status = 'pending' THEN c.due_date ELSE NULL END ASC,
         c.first_sent_at DESC,
         c.created_at DESC
       LIMIT ?`,
    )
      .bind(context.businessId, limit)
      .all<QueueRow>(),
  ]);

  const templatesByLocale = new Map<string, TemplateRow>();
  for (const row of templatesResult.results ?? []) {
    if (!templatesByLocale.has(row.locale)) templatesByLocale.set(row.locale, row);
  }

  const rows = (rowsResult.results ?? []).map((row) => {
    const amount = Number(row.amount_millimes ?? 0);
    const refunded = Number(row.refunded_millimes ?? 0);
    const effectiveAmountMillimes = Math.max(0, amount - refunded);
    const doNotContact = row.do_not_contact_at !== null;
    const dueState = computeDueState(today, row.remind_from_date, row.due_date, row.send_by_date);
    const manualOpened =
      row.log_id !== null &&
      (row.log_opened_at !== null ||
        row.log_status === 'manual_opened' ||
        row.log_status === 'manual_confirmed');
    const manualConfirmedAt =
      row.log_confirmed_at ??
      (row.log_status === 'manual_confirmed' ? row.log_opened_at : null);
    const manualConfirmed = manualConfirmedAt !== null || row.log_status === 'manual_confirmed';

    const resolved = resolveTemplateForLocales(templatesByLocale, [
      row.customer_locale,
      context.settings.fallback_locale,
      'fr',
    ]);

    const blocker = computeBlocker({
      status: row.status,
      doNotContact,
      dueState,
      manualOpened,
      manualConfirmed,
      nextContactAfter: row.next_contact_after,
      nowMs,
      today,
      remindFromDate: row.remind_from_date,
      enabled,
    });

    const nextContactMs = row.next_contact_after ? Date.parse(row.next_contact_after) : Number.NaN;
    const inCooldown = Number.isFinite(nextContactMs) && nextContactMs > nowMs;
    const notDueYet = today < row.remind_from_date;
    const contactable =
      enabled &&
      !doNotContact &&
      dueState !== 'expired' &&
      !inCooldown &&
      !notDueYet &&
      row.customer_status === 'active';

    const canOpenManual = row.status === 'pending' && contactable;
    const canConfirmManual =
      row.status === 'pending' && manualOpened && !manualConfirmed && contactable;
    const canSkip = row.status === 'pending';

    let manualMessage: string | null = null;
    if (row.status === 'pending' && canOpenManual) {
      const rendered = renderTemplate(
        resolved.body,
        buildTemplateVariables({
          customerName: row.customer_name,
          serviceName: row.service_name,
          businessName: context.businessName,
          dueDate: row.due_date,
        }),
      );
      manualMessage = rendered.body;
    }

    return {
      id: row.id,
      customerId: row.customer_id,
      customerName: row.customer_name,
      phone: row.phone,
      locale: resolved.locale,
      serviceId: row.service_id,
      serviceName: row.service_name,
      visitedAt: row.visited_at,
      localDate: row.local_date,
      amountMillimes: amount,
      effectiveAmountMillimes,
      dueDate: row.due_date,
      remindFromDate: row.remind_from_date,
      sendByDate: row.send_by_date,
      status: row.status,
      statusReason: row.status_reason,
      dueState,
      doNotContact,
      firstSentAt: row.first_sent_at,
      contactedChannel: row.contacted_channel,
      convertedAt: row.converted_at,
      conversionType: row.conversion_type,
      recoveredAmountMillimes: Number(row.recovered_amount_millimes ?? 0),
      manualOpened,
      manualConfirmedAt,
      canOpenManual,
      canConfirmManual,
      canSkip,
      blocker,
      manualMessage,
      waUrl: canOpenManual && manualMessage !== null
        ? buildWhatsAppUrl(row.phone, manualMessage)
        : null,
    };
  });

  return ok({
    rows,
    total: Number(countRow?.total ?? 0),
    today,
  });
}
