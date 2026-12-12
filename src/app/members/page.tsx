import { AppHeader, PageShell } from "@/components/AppHeader";
import { RegisteredMembers } from "@/components/RegisteredMembers";
import { getAdminContext } from "@/lib/auth/session";

export default async function MembersPage() {
  // getAdminContext covers both admin tiers and redirects attendees and
  // anonymous visitors, and hands back the role the nav needs.
  const { role } = await getAdminContext("/members");

  return (
    <PageShell>
      <AppHeader role={role} subtitle="Registered members" />
      <main className="mx-auto w-full min-w-0 max-w-5xl px-4 py-8 sm:px-6">
        <RegisteredMembers />
      </main>
    </PageShell>
  );
}
