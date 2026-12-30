import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { TemplatesTab } from '@/features/loyalty/components/TemplatesTab';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

export default function LoyaltyTemplatesPage() {
  const { copy, locale, data, refreshToken } = useLoyaltyWorkspace();
  const { toast } = useToast();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.templates.title}
        description={copy.templates.description}
      />
      <WorkspaceGate>
        {data ? (
          <TemplatesTab
            canManage={data.permissions.canManage}
            copy={copy}
            locale={locale}
            toast={toast}
            refreshToken={refreshToken}
          />
        ) : null}
      </WorkspaceGate>
    </div>
  );
}
