import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { ProgramTab } from '@/features/loyalty/components/ProgramTab';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

export default function LoyaltySettingsPage() {
  const { copy, data, design, handleProgramSaved } = useLoyaltyWorkspace();
  const { toast } = useToast();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.program.title}
        description={copy.program.description}
      />
      <WorkspaceGate isSettings>
        {data ? (
          <ProgramTab
            program={data.program}
            business={data.business}
            services={data.services}
            canManage={data.permissions.canManage}
            design={design}
            copy={copy}
            toast={toast}
            onSaved={handleProgramSaved}
          />
        ) : null}
      </WorkspaceGate>
    </div>
  );
}
