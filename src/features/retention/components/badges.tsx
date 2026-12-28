import { Badge, type BadgeTone } from '@/components/ui/badge';
import type { RetentionCopy } from '../copy';
import type { CycleStatus, DueState } from '../types';

const DUE_TONES: Record<DueState, BadgeTone> = {
  upcoming: 'outline',
  due: 'warning',
  overdue: 'danger',
  expired: 'neutral',
};

const STATUS_TONES: Record<CycleStatus, BadgeTone> = {
  pending: 'warning',
  sent: 'info',
  converted: 'success',
  skipped: 'neutral',
  failed: 'danger',
  cancelled: 'neutral',
};

export function DueStateBadge({ state, copy }: { state: DueState; copy: RetentionCopy }) {
  const tone = DUE_TONES[state] ?? 'neutral';
  const label = copy.dueState[state] ?? state;
  return (
    <Badge size="sm" tone={tone} dot>
      {label}
    </Badge>
  );
}

export function CycleStatusBadge({ status, copy }: { status: CycleStatus; copy: RetentionCopy }) {
  const tone = STATUS_TONES[status] ?? 'neutral';
  const label = copy.status[status] ?? status;
  return (
    <Badge size="sm" tone={tone} dot>
      {label}
    </Badge>
  );
}
