import { AccountsManager } from "@/components/AccountsManager";
import { AppHeader, PageShell } from "@/components/AppHeader";
import { requireSuperAdminPage } from "@/lib/auth/session";

export default async function AccountsPage() {
  await requireSuperAdminPage("/accounts");

  return (
    <PageShell>
      <AppHeader role="super-admin" subtitle="Admin accounts" />
      <main className="mx-auto w-full min-w-0 max-w-3xl px-4 py-8 sm:px-6">
        <AccountsManager />
      </main>
    </PageShell>
  );
}
