import { AppHeader, PageShell } from "@/components/AppHeader";
import { AuthDialogMount, LandingAuthActions } from "@/components/LandingShell";
import { ConcertLanding } from "@/components/ConcertLanding";
import { getSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const LANDING_SUBTITLE = "Paskong Arcus: A Night of OPM · Dec 19, 2026";

export default async function HomePage() {
  const session = await getSession();

  // `/` is the public concert landing for everyone. Signed-in attendees reach
  // their QR ticket on /dashboard; admins get the role-aware nav in the header.
  return (
    // candy-theme scopes the carnival palette to the public landing page;
    // signed-in workspace pages keep the neutral tokens.
    <div className="candy-theme flex min-h-dvh w-full min-w-0 flex-col">
      <PageShell>
        <AppHeader
          festive
          role={session.status === "authenticated" ? session.role : undefined}
          subtitle={LANDING_SUBTITLE}
        >
          {session.status === "authenticated" ? null : <LandingAuthActions />}
        </AppHeader>
        <ConcertLanding authenticated={session.status === "authenticated"} />
        {session.status === "authenticated" ? null : <AuthDialogMount />}
      </PageShell>
    </div>
  );
}
