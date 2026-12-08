import { AppHeader, PageShell } from "@/components/AppHeader";
import { ScannerWorkspace } from "@/components/ScannerWorkspace";
import { getAdminContext } from "@/lib/auth/session";

export default async function ScannerPage() {
  const context = await getAdminContext("/scanner");

  return (
    <PageShell>
      <AppHeader role={context.role} subtitle="Scanner View" />
      <ScannerWorkspace
        isOrganizationAdmin={context.role === "organization"}
        lockedOrganizationId={
          context.role === "organization" ? context.organizationId : null
        }
      />
    </PageShell>
  );
}
