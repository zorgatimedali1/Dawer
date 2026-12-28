import { useEffect, useId, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import { interpolate, type RetentionCopy } from '../copy';
import { cancelledCyclesCount } from '../format';
import type { OptOutResult, OptOutScope, RetentionCustomer } from '../types';
import { ConfirmModal } from './ConfirmModal';

export interface OptOutModalProps {
  customer: RetentionCustomer | null;
  copy: RetentionCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onClose: () => void;
  onDone: (result: OptOutResult, customer: RetentionCustomer) => void | Promise<void>;
}

export function OptOutModal({ customer, copy, toast, onClose, onDone }: OptOutModalProps) {
  const scopeId = useId();
  const noteId = useId();
  const [scope, setScope] = useState<OptOutScope>('all');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (customer) {
      setScope('all');
      setNote('');
      setError(null);
      setSubmitting(false);
    }
  }, [customer]);

  const handleClose = () => {
    if (!submitting) onClose();
  };

  const handleConfirm = async () => {
    if (!customer || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const trimmedNote = note.trim();
      const result = await retentionApi.optOutCustomer(customer.id, {
        scope,
        source: 'merchant_dashboard',
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      const cancelled = cancelledCyclesCount(result.cancelledCycles);
      const name = result.customer?.fullName || customer.fullName;
      toast({
        title: copy.clients.optOutSuccessTitle,
        description: interpolate(copy.clients.optOutSuccessDescription, {
          name,
          count: cancelled,
        }),
        tone: 'success',
      });
      await onDone(result, customer);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message ? cause.message : copy.clients.optOutErrorTitle,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ConfirmModal
      open={customer !== null}
      title={copy.clients.optOutTitle}
      description={
        customer
          ? interpolate(copy.clients.optOutDescription, { name: customer.fullName })
          : undefined
      }
      confirmLabel={copy.clients.optOutConfirm}
      cancelLabel={copy.common.cancel}
      tone="danger"
      loading={submitting}
      error={error}
      closeOnBackdrop={false}
      onCancel={handleClose}
      onConfirm={() => void handleConfirm()}
    >
      <p className="flex items-start gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3 py-2.5 text-[13px] leading-relaxed text-warning-800 dark:bg-warning-900/25 dark:text-warning-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{copy.clients.optOutWarning}</span>
      </p>

      <Field label={copy.clients.optOutScopeLabel} htmlFor={scopeId}>
        <Select
          id={scopeId}
          value={scope}
          onChange={(event) => setScope(event.target.value as OptOutScope)}
          disabled={submitting}
        >
          <option value="all">{copy.clients.optOutScopeAll}</option>
          <option value="whatsapp">{copy.clients.optOutScopeWhatsapp}</option>
          <option value="sms">{copy.clients.optOutScopeSms}</option>
          <option value="email">{copy.clients.optOutScopeEmail}</option>
        </Select>
      </Field>

      <Field label={copy.clients.optOutNoteLabel} htmlFor={noteId}>
        <Input
          id={noteId}
          type="text"
          maxLength={240}
          placeholder={copy.clients.optOutNotePlaceholder}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          disabled={submitting}
        />
      </Field>

      <p className="text-[12px] leading-relaxed text-ink-subtle">{copy.clients.optOutSourceNote}</p>
    </ConfirmModal>
  );
}

export default OptOutModal;
