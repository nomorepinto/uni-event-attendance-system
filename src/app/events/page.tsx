import { AddEventForm } from "@/components/AddEventForm";
import { AppHeader, PageShell } from "@/components/AppHeader";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getAdminContext } from "@/lib/auth/session";
import { getEvents } from "@/lib/dynamodb/events";
import { listOrganizations } from "@/lib/dynamodb/organizations";
import { organizationIdFromKey } from "@/store/dynamodb-keys";

export const dynamic = "force-dynamic";

function formatEventDate(gsi1sk: string): string {
  const timestamp = Number(gsi1sk);
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return "—";
  }
  return new Date(timestamp).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default async function EventsPage() {
  const context = await getAdminContext("/events");

  // Organization admins only see their own events; super-admins see all.
  const organizationEvents =
    context.role === "organization" ? context.organizationId ?? undefined : undefined;

  const [events, organizations] = await Promise.all([
    getEvents(organizationEvents),
    listOrganizations().catch(() => []),
  ]);

  const organizationLabels = new Map(
    organizations.map((organization) => [
      organization.value,
      organization.label,
    ]),
  );

  return (
    <PageShell>
      <AppHeader role={context.role} subtitle="Event Creation" />
      <main className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-8 px-4 py-8 sm:px-6">
        <AddEventForm
          isOrganizationAdmin={context.role === "organization"}
          lockedOrganizationId={
            context.role === "organization" ? context.organizationId : null
          }
        />

        <Card>
          <CardHeader>
            <CardTitle>Past events</CardTitle>
            <CardDescription>
              {context.role === "organization"
                ? "Events created for your organization, newest first."
                : "Every event in the registry, newest first."}
            </CardDescription>
          </CardHeader>
          <CardPanel>
            <div className="max-h-96 overflow-y-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Organization</TableHead>
                    <TableHead>Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {events.length === 0 ? (
                    <TableRow>
                      <TableCell
                        className="py-8 text-center text-muted-foreground"
                        colSpan={3}
                      >
                        No events yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    events.map((event) => (
                      <TableRow key={event.PK}>
                        <TableCell className="font-medium">
                          {event.name}
                        </TableCell>
                        <TableCell>
                          {organizationLabels.get(
                            organizationIdFromKey(event.GSI3SK),
                          ) ?? "—"}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {formatEventDate(event.GSI1SK)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardPanel>
        </Card>
      </main>
    </PageShell>
  );
}
