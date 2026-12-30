import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { RewardsTab } from '@/features/loyalty/components/RewardsTab';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

export default function LoyaltyRewardsPage() {
  const { copy, locale, refreshToken, handleKpisRefresh } = useLoyaltyWorkspace();
  const { toast } = useToast();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.rewards.title}
        description={copy.rewards.description}
      />
      <WorkspaceGate>
        <RewardsTab
          copy={copy}
          locale={locale}
          toast={toast}
          refreshToken={refreshToken}
          onChanged={handleKpisRefresh}
        />
      </WorkspaceGate>
    </div>
  );
}
