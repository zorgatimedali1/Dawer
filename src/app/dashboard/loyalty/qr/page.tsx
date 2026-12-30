import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { QrPosterTab } from '@/features/loyalty/components/QrPosterTab';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

export default function LoyaltyQrPage() {
  const { copy, data, design, refreshToken } = useLoyaltyWorkspace();
  const { toast } = useToast();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.qr.title}
        description={copy.qr.description}
      />
      <WorkspaceGate>
        {data ? (
          <QrPosterTab
            program={data.program}
            business={data.business}
            canManage={data.permissions.canManage}
            design={design}
            copy={copy}
            toast={toast}
            refreshToken={refreshToken}
          />
        ) : null}
      </WorkspaceGate>
    </div>
  );
}
