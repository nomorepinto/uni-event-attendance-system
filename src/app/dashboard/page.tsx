import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { AppHeader, PageShell } from "@/components/AppHeader";
import { AttendeeTicket } from "@/components/AttendeeTicket";
import { getSession } from "@/lib/auth/session";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth/cookie-names";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await getSession();

  if (session.status !== "authenticated") {
    redirect("/");
  }

  // The QR ticket is the attendee workspace; admins belong in the scanner.
  if (session.role !== "attendee") {
    redirect("/scan");
  }

  const cookieStore = await cookies();
  const hasAuth =
    cookieStore.has(ACCESS_COOKIE) || cookieStore.has(REFRESH_COOKIE);

  return (
    <PageShell>
      <AppHeader role={session.role} subtitle="My concert ticket" />
      <main className="mx-auto flex w-full min-w-0 max-w-xl flex-col gap-6 px-4 py-8 sm:px-6">
        <AttendeeTicket hasAuth={hasAuth} username={session.username} />
      </main>
    </PageShell>
  );
}
