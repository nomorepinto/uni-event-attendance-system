import { AttendeeOrganizationPicker } from "@/components/AttendeeOrganizationPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import { generateQrDataUrl } from "@/lib/qr-code";
import { getMember } from "@/lib/dynamodb/members";
import { listOrganizations } from "@/lib/dynamodb/organizations";
import { CompleteProfile } from "@/components/CompleteProfile";

const EVENT_TITLE = "Paskong Arcus: A Night of OPM";
const EVENT_DATE = "Friday, December 19, 2026 · 6:00 PM";
const EVENT_VENUE = "MMDA University Gymnasium";

/**
 * Logged-in attendee view on `/`: the concert ticket. The QR payload is the
 * Cognito username (email), matching the MEMBER# key in DynamoDB.
 */
export async function AttendeeTicket({
  username,
  hasAuth,
}: {
  username: string;
  hasAuth: boolean;
}) {
  const member = await getMember(username);

  if (!member) {
    return <CompleteProfile email={username} />;
  }

  const qrDataUrl = await generateQrDataUrl(member.email || username);
  const organizations = hasAuth
    ? await listOrganizations().catch(() => [])
    : [];
  const currentOrganization = member.current_organization.trim();
  const organizationLabels = new Map(
    organizations.map((organization) => [organization.value, organization.label]),
  );

  return (
    <div className="relative mx-auto w-full max-w-md">
      {/* glow behind the ticket */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-6 -z-10 rounded-[2rem] bg-[radial-gradient(50%_50%_at_50%_0%,rgba(16,185,129,0.15),transparent_70%),radial-gradient(50%_50%_at_50%_100%,rgba(245,158,11,0.12),transparent_70%)]"
      />
      <Card className="overflow-hidden py-0">
        {/* ticket header band */}
        <div className="bg-linear-to-r from-emerald-700 via-emerald-600 to-amber-500 px-6 py-5 text-white">
          <p className="text-[11px] font-semibold tracking-[0.2em] uppercase text-emerald-100">
            Admit One · Free
          </p>
          <h2 className="mt-1 text-xl font-bold leading-tight">{EVENT_TITLE}</h2>
          <p className="mt-1 text-sm text-emerald-50/90">
            {EVENT_DATE} · {EVENT_VENUE}
          </p>
        </div>

        {/* perforated edge */}
        <div className="relative">
          <span
            aria-hidden
            className="absolute -left-3 -top-3 size-6 rounded-full bg-background"
          />
          <span
            aria-hidden
            className="absolute -right-3 -top-3 size-6 rounded-full bg-background"
          />
          <div className="border-b border-dashed border-border" />
        </div>

        <CardPanel className="flex flex-col items-center gap-5 px-6 py-6">
          <div className="rounded-lg bg-white p-3 shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element -- server-generated data URL */}
            <img
              alt={`QR ticket for ${member.full_name || username}`}
              className="size-56 object-contain"
              height={224}
              src={qrDataUrl}
              width={224}
            />
          </div>
          <p className="text-center text-xs text-muted-foreground">
            Show this at the gate, or download it beforehand — the scan works
            offline once saved.
          </p>

          <Button
            className="w-full"
            render={
              <a
                download={`paskong-arcus-ticket-${username}.png`}
                href={qrDataUrl}
              />
            }
          >
            Download QR ticket
          </Button>

          <dl className="grid w-full gap-3 text-sm">
            <TicketRow label="Name" value={member.full_name || "—"} />
            <TicketRow label="Student number" value={member.student_id || "—"} />
            <TicketRow label="Program year" value={member.course || "—"} />
            <TicketRow label="Department" value={member.department || "—"} />
            <TicketRow label="Account" value={member.email || username} />
          </dl>

          {hasAuth && organizations.length > 0 ? (
            <AttendeeOrganizationPicker
              currentOrganizationId={currentOrganization}
              organizations={organizations.map(({ label, value }) => ({
                label,
                value,
              }))}
            />
          ) : currentOrganization ? (
            <Badge variant="secondary">
              Representing:{" "}
              {organizationLabels.get(currentOrganization) ??
                currentOrganization}
            </Badge>
          ) : null}
        </CardPanel>
      </Card>
    </div>
  );
}

function TicketRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-dashed border-border/60 pb-2 last:border-none">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium text-foreground">
        {value}
      </dd>
    </div>
  );
}
