"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
} from "lucide-react";
import { AsyncLoadingOverlay } from "@/components/AsyncLoadingOverlay";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  MEMBER_PAGE_SIZE,
  clampMemberPageIndex,
  memberPageCount,
  sliceMemberPage,
} from "@/lib/members";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";
import { useMembersStore } from "@/store/useMembersStore";

export function RegisteredMembers() {
  const members = useMembersStore((state) => state.members);
  const membersCount = useMembersStore((state) => state.membersCount);
  const membersError = useMembersStore((state) => state.membersError);
  const membersLoading = useMembersStore((state) => state.membersLoading);
  const loadMembers = useMembersStore((state) => state.loadMembers);
  const [pageIndex, setPageIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  // The CSV is assembled on the server from every member item, so it carries
  // the columns this paginated table does not show (program year, department,
  // organization) and is not limited to the current page.
  async function handleExportCsv() {
    setExporting(true);
    setExportError(null);

    try {
      const response = await fetch("/api/members/export", { cache: "no-store" });
      if (!response.ok) {
        const data = await readResponseJson(response);
        throw new Error(
          apiErrorMessage(data, "Failed to download the member list."),
        );
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "registered-members.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(
        requestErrorMessage(
          error,
          "Could not download the member list. Please try again.",
        ),
      );
    } finally {
      setExporting(false);
    }
  }

  const pageCount = memberPageCount(members.length, MEMBER_PAGE_SIZE);
  const currentPage = clampMemberPageIndex(pageIndex, pageCount);
  const visibleMembers = useMemo(
    () => sliceMemberPage(members, currentPage, MEMBER_PAGE_SIZE),
    [members, currentPage],
  );
  const firstRow = members.length === 0 ? 0 : currentPage * MEMBER_PAGE_SIZE + 1;
  const lastRow = currentPage * MEMBER_PAGE_SIZE + visibleMembers.length;

  return (
    <div className="flex flex-col gap-6">
      <Card aria-busy={membersLoading} className="relative">
        {membersLoading ? (
          <AsyncLoadingOverlay label="Loading members..." />
        ) : null}
        <CardHeader>
          <CardTitle>Registered members</CardTitle>
          <CardDescription>
            Every member holding a QR code, counted from the member items in the
            attendance table.
          </CardDescription>
        </CardHeader>
        <CardPanel>
          <div className="flex items-baseline gap-2">
            {membersLoading && membersCount === 0 ? (
              <Skeleton className="h-10 w-28" />
            ) : (
              <span className="font-semibold text-4xl tabular-nums">
                {membersCount}
              </span>
            )}
            <span className="text-sm text-muted-foreground">
              {membersCount === 1 ? "member" : "members"}
            </span>
          </div>
        </CardPanel>
      </Card>

      {membersError ? (
        <Alert variant="error">
          <CircleAlertIcon />
          <AlertTitle>Could not load members</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{membersError}</span>
            <Button
              disabled={membersLoading}
              onClick={() => void loadMembers(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Member list</CardTitle>
          <CardDescription>
            {members.length === 0
              ? "No members registered yet."
              : `Rows ${firstRow}-${lastRow} of ${members.length}.`}
          </CardDescription>
          <CardAction>
            <Button
              disabled={membersLoading || members.length === 0 || exporting}
              loading={exporting}
              onClick={() => void handleExportCsv()}
              size="sm"
              type="button"
              variant="outline"
            >
              Download Members CSV
            </Button>
          </CardAction>
        </CardHeader>
        <CardPanel className="flex flex-col gap-4">
          {exportError ? (
            <Alert variant="error">
              <CircleAlertIcon />
              <AlertTitle>Export failed</AlertTitle>
              <AlertDescription>{exportError}</AlertDescription>
            </Alert>
          ) : null}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Student Number</TableHead>
                <TableHead>Email</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleMembers.map((member) => (
                // The member item is keyed by email, so it is the one column
                // guaranteed unique across rows.
                <TableRow key={member.email}>
                  <TableCell className="font-medium">
                    {member.full_name || "Unnamed"}
                  </TableCell>
                  <TableCell>{member.student_id || "—"}</TableCell>
                  <TableCell>{member.email}</TableCell>
                </TableRow>
              ))}
              {!membersLoading && visibleMembers.length === 0 ? (
                <TableRow>
                  <TableCell
                    className="py-8 text-center text-muted-foreground"
                    colSpan={3}
                  >
                    No members found.
                  </TableCell>
                </TableRow>
              ) : null}
              {membersLoading
                ? [0, 1, 2].map((row) => (
                    <TableRow key={row}>
                      <TableCell>
                        <Skeleton className="h-4 w-2/3" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-1/2" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-3/4" />
                      </TableCell>
                    </TableRow>
                  ))
                : null}
            </TableBody>
          </Table>
        </CardPanel>
      </Card>

      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3">
          <Button
            disabled={currentPage <= 0 || membersLoading}
            onClick={() => setPageIndex(currentPage - 1)}
            size="sm"
            type="button"
            variant="outline"
          >
            <ChevronLeftIcon />
            Previous
          </Button>
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>Page</span>
            <span className="tabular-nums">
              {currentPage + 1} of {pageCount}
            </span>
          </span>
          <Button
            disabled={currentPage >= pageCount - 1 || membersLoading}
            onClick={() => setPageIndex(currentPage + 1)}
            size="sm"
            type="button"
            variant="outline"
          >
            Next
            <ChevronRightIcon />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
