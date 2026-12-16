import { AppHeader, PageShell } from "@/components/AppHeader";
import { AuthDialogMount, LandingAuthActions } from "@/components/LandingShell";
import { ConcertLanding } from "@/components/ConcertLanding";
import { getSession } from "@/lib/auth/session";
import { countMemberItems } from "@/lib/dynamodb/members";
import { REGISTRATION_MEMBER_LIMIT } from "@/lib/member-registration";

export const dynamic = "force-dynamic";

const LANDING_SUBTITLE = "Paskong Mapúan 2026 · Dec 16, 2026";

export default async function HomePage() {
  const session = await getSession();

  // Capacity scan on every site open (cached briefly inside countMemberItems).
  // A scan failure must never take down the landing page, so it degrades to
  // "not at capacity" and lets registration proceed normally.
  let memberCount = 0;
  try {
    memberCount = await countMemberItems();
  } catch {
    memberCount = 0;
  }
  // REGISTRATION_MEMBER_LIMIT of 0 means no member limit (MEMBER_LIMIT env).
  const capacityReached =
    REGISTRATION_MEMBER_LIMIT > 0 && memberCount > REGISTRATION_MEMBER_LIMIT;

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
        {session.status === "authenticated" ? null : (
          <AuthDialogMount
            capacityReached={capacityReached}
            memberCount={memberCount}
            memberLimit={REGISTRATION_MEMBER_LIMIT}
          />
        )}
      </PageShell>
    </div>
  );
}
