import { Info } from 'lucide-react';
import type { ToastItem } from '@/components/ui/toast';
import type { RetentionCopy } from '../copy';
import type { BootstrapData, TemplateLocale, UiLocale } from '../types';
import { ServicesSection } from './ServicesSection';
import { SettingsSection } from './SettingsSection';
import { TemplateSection } from './TemplateSection';

export interface SettingsTabProps {
  bootstrap: BootstrapData;
  drafts: Partial<Record<TemplateLocale, string>>;
  onDraftChange: (locale: TemplateLocale, value: string) => void;
  onDraftReset: (locale: TemplateLocale) => void;
  onChanged: () => void | Promise<void>;
  copy: RetentionCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

export function SettingsTab({
  bootstrap,
  drafts,
  onDraftChange,
  onDraftReset,
  onChanged,
  copy,
  locale,
  toast,
}: SettingsTabProps) {
  const canManage = Boolean(bootstrap.permissions?.canManage);

  return (
    <div className="flex flex-col gap-5">
      {!canManage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-info-600/25 bg-info-50 px-4 py-3.5 text-info-900 dark:bg-info-900/25 dark:text-info-100"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-info-600 dark:text-info-300" aria-hidden />
          <div className="min-w-0 space-y-0.5">
            <p className="text-[13.5px] font-semibold">{copy.settings.readOnlyTitle}</p>
            <p className="text-[13px] leading-relaxed">{copy.settings.readOnlyDescription}</p>
          </div>
        </div>
      ) : null}

      <ServicesSection
        services={bootstrap.services}
        canManage={canManage}
        copy={copy}
        locale={locale}
        toast={toast}
        onChanged={onChanged}
      />

      <TemplateSection
        templates={bootstrap.templates}
        businessName={bootstrap.business?.name ?? ''}
        today={bootstrap.today ?? ''}
        canManage={canManage}
        drafts={drafts}
        onDraftChange={onDraftChange}
        onDraftReset={onDraftReset}
        onSaved={onChanged}
        copy={copy}
        toast={toast}
      />

      <SettingsSection
        key={bootstrap.settings.updatedAt}
        settings={bootstrap.settings}
        businessTimezone={bootstrap.business?.timezone ?? bootstrap.settings.timezone}
        canManage={canManage}
        copy={copy}
        toast={toast}
        onSaved={onChanged}
      />
    </div>
  );
}

export default SettingsTab;
