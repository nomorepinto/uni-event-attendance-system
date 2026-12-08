import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { AppHeader, PageShell } from "@/components/AppHeader";
import { AttendeeTicket } from "@/components/AttendeeTicket";
import { AuthDialogMount, LandingAuthActions } from "@/components/LandingShell";
import { ConcertLanding } from "@/components/ConcertLanding";
import { getSession } from "@/lib/auth/session";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth/cookie-names";

export const dynamic = "force-dynamic";

const LANDING_SUBTITLE = "Paskong Arcus: A Night of OPM · Dec 19, 2026";

export default async function HomePage() {
  const session = await getSession();

  if (session.status === "authenticated") {
    // Admins manage attendance; their home is the scanner.
    if (session.role !== "attendee") {
      redirect("/scanner");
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

  return (
    // candy-theme scopes the carnival palette to the public landing page;
    // signed-in workspace pages keep the neutral tokens.
    <div className="candy-theme flex min-h-dvh w-full min-w-0 flex-col">
      <PageShell>
        <AppHeader festive subtitle={LANDING_SUBTITLE}>
          <LandingAuthActions />
        </AppHeader>
        <ConcertLanding />
        <AuthDialogMount />
      </PageShell>
    </div>
  );
}
