import { AppHeader, PageShell } from "@/components/AppHeader";
import { RegisteredMembers } from "@/components/RegisteredMembers";
import { requireAdminPage } from "@/lib/auth/session";

export default async function MembersPage() {
  await requireAdminPage("/members");

  return (
    <PageShell>
      <AppHeader subtitle="Registered members" />
      <main className="mx-auto w-full min-w-0 max-w-5xl px-4 py-8 sm:px-6">
        <RegisteredMembers />
      </main>
    </PageShell>
  );
}
