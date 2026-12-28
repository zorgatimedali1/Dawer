import { useMemo, useState } from 'react';
import { Archive, Pencil, Plus, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import { interpolate, type RetentionCopy } from '../copy';
import { formatTnd } from '../format';
import type { RetentionService, UiLocale } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { ServiceFormModal } from './ServiceFormModal';

export interface ServicesSectionProps {
  services: RetentionService[];
  canManage: boolean;
  copy: RetentionCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onChanged: () => void | Promise<void>;
}

export function ServicesSection({
  services,
  canManage,
  copy,
  locale,
  toast,
  onChanged,
}: ServicesSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RetentionService | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<RetentionService | null>(null);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const activeServices = useMemo(
    () => services.filter((service) => service.active && !service.archivedAt),
    [services],
  );
  const archivedServices = useMemo(
    () => services.filter((service) => !service.active || service.archivedAt),
    [services],
  );

  const openAdd = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (service: RetentionService) => {
    setEditing(service);
    setFormOpen(true);
  };

  const handleSaved = async () => {
    setFormOpen(false);
    setEditing(null);
    await onChanged();
  };

  const openArchive = (service: RetentionService) => {
    setArchiveError(null);
    setArchiveTarget(service);
  };

  const handleArchive = async () => {
    if (!archiveTarget || archiveLoading) return;
    const target = archiveTarget;
    setArchiveLoading(true);
    setArchiveError(null);
    try {
      await retentionApi.archiveService(target.id);
      setArchiveTarget(null);
      toast({
        title: copy.settings.archive.successTitle,
        description: interpolate(copy.settings.archive.successDescription, { name: target.name }),
        tone: 'success',
      });
      await onChanged();
    } catch (cause) {
      setArchiveError(
        cause instanceof Error && cause.message ? cause.message : copy.settings.archive.errorTitle,
      );
    } finally {
      setArchiveLoading(false);
    }
  };

  const metaPills = (service: RetentionService) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center rounded-md bg-surface-2 px-2 py-0.5 text-[12px] text-ink-muted">
        {interpolate(copy.settings.services.cycle, { days: service.cycleDays })}
      </span>
      <span className="inline-flex items-center rounded-md bg-surface-2 px-2 py-0.5 text-[12px] text-ink-muted">
        {service.reminderLeadDays === 0
          ? copy.settings.services.leadSameDay
          : interpolate(copy.settings.services.lead, { days: service.reminderLeadDays })}
      </span>
      <span className="inline-flex items-center rounded-md bg-surface-2 px-2 py-0.5 text-[12px] text-ink-muted">
        {service.defaultPriceMillimes > 0
          ? formatTnd(service.defaultPriceMillimes, locale)
          : copy.settings.services.noPrice}
      </span>
    </div>
  );

  return (
    <Card>
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
              {copy.settings.services.title}
            </h3>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
              {copy.settings.services.description}
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={openAdd}
            disabled={!canManage}
            title={!canManage ? copy.settings.services.ownerOnly : undefined}
            className="shrink-0 self-start"
          >
            <Plus className="h-4 w-4" aria-hidden />
            {copy.settings.services.add}
          </Button>
        </div>

        {services.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-surface-2/40">
            <EmptyState
              icon={Sparkles}
              size="sm"
              title={copy.settings.services.empty}
              action={
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={openAdd}
                  disabled={!canManage}
                  title={!canManage ? copy.settings.services.ownerOnly : undefined}
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  {copy.settings.services.add}
                </Button>
              }
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {activeServices.length > 0 ? (
              <ul className="flex flex-col gap-2.5">
                {activeServices.map((service) => (
                  <li
                    key={service.id}
                    className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-4"
                  >
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-[14px] font-semibold text-ink">{service.name}</p>
                        <Badge size="sm" tone="success" dot>
                          {copy.settings.services.activeBadge}
                        </Badge>
                      </div>
                      {metaPills(service)}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEdit(service)}
                        disabled={!canManage}
                        title={!canManage ? copy.settings.services.ownerOnly : undefined}
                        aria-label={interpolate(copy.settings.services.editAria, {
                          name: service.name,
                        })}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        {copy.settings.services.edit}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openArchive(service)}
                        disabled={!canManage}
                        title={!canManage ? copy.settings.services.ownerOnly : undefined}
                        aria-label={interpolate(copy.settings.services.archiveAria, {
                          name: service.name,
                        })}
                        className="text-danger-700 hover:bg-danger-50 hover:text-danger-800 dark:text-danger-300 dark:hover:bg-danger-900/30"
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden />
                        {copy.settings.services.archive}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}

            {archivedServices.length > 0 ? (
              <div className="space-y-2">
                <p className="text-[12px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                  {interpolate(copy.settings.services.archivedGroup, {
                    count: archivedServices.length,
                  })}
                </p>
                <ul className="flex flex-col gap-2">
                  {archivedServices.map((service) => (
                    <li
                      key={service.id}
                      className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2/50 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-[13.5px] font-medium text-ink-muted">
                            {service.name}
                          </p>
                          <Badge size="sm" tone="neutral">
                            {copy.settings.services.archivedBadge}
                          </Badge>
                        </div>
                        {metaPills(service)}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <ServiceFormModal
        open={formOpen}
        service={editing}
        canManage={canManage}
        copy={copy}
        locale={locale}
        toast={toast}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={handleSaved}
      />

      <ConfirmModal
        open={archiveTarget !== null}
        title={
          archiveTarget
            ? interpolate(copy.settings.archive.title, { name: archiveTarget.name })
            : copy.settings.services.archive
        }
        confirmLabel={copy.settings.archive.confirm}
        cancelLabel={copy.settings.archive.cancel}
        tone="danger"
        loading={archiveLoading}
        error={archiveError}
        closeOnBackdrop={false}
        onCancel={() => {
          if (!archiveLoading) setArchiveTarget(null);
        }}
        onConfirm={() => void handleArchive()}
      >
        <p className="text-[13px] leading-relaxed text-ink-muted">{copy.settings.archive.body}</p>
      </ConfirmModal>
    </Card>
  );
}

export default ServicesSection;
