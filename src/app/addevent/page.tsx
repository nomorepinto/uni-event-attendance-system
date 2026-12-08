import { AddEventForm } from "@/components/AddEventForm";
import { AppHeader, PageShell } from "@/components/AppHeader";
import { getAdminContext } from "@/lib/auth/session";

export default async function AddEventPage() {
  const context = await getAdminContext("/addevent");

  return (
    <PageShell>
      <AppHeader role={context.role} subtitle="Event Creation" />
      <main className="mx-auto w-full min-w-0 max-w-xl px-4 py-8 sm:px-6">
        <AddEventForm
          isOrganizationAdmin={context.role === "organization"}
          lockedOrganizationId={
            context.role === "organization" ? context.organizationId : null
          }
        />
      </main>
    </PageShell>
  );
}
