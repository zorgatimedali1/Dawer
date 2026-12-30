import { useEffect } from 'react';
import { withAlpha, readableInk } from '../format';
import type { Palette } from '../types';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  palette: Palette;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  palette,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="loyalty-confirm-title"
        className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl"
        style={{ color: palette.textColor }}
      >
        <h2 id="loyalty-confirm-title" className="text-lg font-semibold">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
          {body}
        </p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border px-4 py-2.5 text-sm font-semibold transition hover:bg-black/5"
            style={{ borderColor: withAlpha(palette.textColor, 0.16), color: palette.textColor }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold transition hover:brightness-95"
            style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
