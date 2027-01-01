import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { CardsTab } from '@/features/loyalty/components/CardsTab';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

export default function LoyaltyCardsPage() {
  const { copy, locale, data, refreshToken } = useLoyaltyWorkspace();
  const { toast } = useToast();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.cards.title}
        description={copy.cards.description}
      />
      <WorkspaceGate>
        {data ? (
          <CardsTab
            canManage={data.permissions.canManage}
            canAdjustCards={data.permissions.canAdjustCards}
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
