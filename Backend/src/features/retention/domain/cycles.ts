export type DueState = 'upcoming' | 'due' | 'overdue' | 'expired';

/**
 * Calendar-date-only due state (compare YYYY-MM-DD strings lexicographically).
 *   upcoming: today < remind_from
 *   due:      remind_from <= today <= due
 *   overdue:  due < today <= send_by
 *   expired:  today > send_by
 */
export function computeDueState(
  today: string,
  remindFromDate: string,
  dueDate: string,
  sendByDate: string,
): DueState {
  if (today < remindFromDate) return 'upcoming';
  if (today <= dueDate) return 'due';
  if (today <= sendByDate) return 'overdue';
  return 'expired';
}

export type QueueBlocker =
  | 'disabled'
  | 'do_not_contact'
  | 'expired'
  | 'manual_awaiting_confirmation'
  | 'cooldown'
  | 'not_due_yet'
  | null;

export function computeBlocker(input: {
  status: string;
  doNotContact: boolean;
  dueState: DueState;
  manualOpened: boolean;
  manualConfirmed: boolean;
  nextContactAfter: string | null;
  nowMs: number;
  today: string;
  remindFromDate: string;
  enabled?: boolean;
}): QueueBlocker {
  if (input.status !== 'pending') return null;
  if (input.enabled === false) return 'disabled';
  if (input.doNotContact) return 'do_not_contact';
  if (input.dueState === 'expired') return 'expired';
  if (input.manualOpened && !input.manualConfirmed) return 'manual_awaiting_confirmation';
  if (input.nextContactAfter) {
    const nextMs = Date.parse(input.nextContactAfter);
    if (Number.isFinite(nextMs) && nextMs > input.nowMs) return 'cooldown';
  }
  if (input.today < input.remindFromDate) return 'not_due_yet';
  return null;
}
