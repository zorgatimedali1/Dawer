import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  closeOnBackdrop?: boolean;
}

/**
 * Small confirmation dialog built on the shared Modal. Used for manual-send
 * confirmation, skipping a follow-up, archiving a service, and opt-outs so the
 * feature never falls back to window.confirm.
 */
export function ConfirmModal({
  open,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  loading = false,
  error,
  onCancel,
  onConfirm,
  closeOnBackdrop = true,
}: ConfirmModalProps) {
  const handleClose = React.useCallback(() => {
    if (!loading) onCancel();
  }, [loading, onCancel]);

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={title}
      description={description}
      size="sm"
      closeOnBackdrop={closeOnBackdrop && !loading}
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={handleClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === 'danger' ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        {children}
        {error ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/30 dark:text-danger-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export default ConfirmModal;
