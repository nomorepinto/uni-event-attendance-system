"use client";

import { useEffect, useMemo, useState } from "react";
import {
  parseAttendanceRecord,
  useAttendanceStore,
  AttendanceRecord,
} from "@/store/useAttendanceStore";
import { useEventsStore } from "@/store/useEventsStore";
import { useOrganizationsStore } from "@/store/useOrganizationsStore";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogClose,
} from "@/components/ui/alert-dialog";
import { RefreshCw, Trash2 } from "lucide-react";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";

export function AttendanceDashboard() {
  const attendanceHistory = useAttendanceStore((state) => state.attendanceHistory);
  const attendanceLoading = useAttendanceStore((state) => state.attendanceLoading);
  const clearHistory = useAttendanceStore((state) => state.clearHistory);
  const removeAttendanceRecord = useAttendanceStore(
    (state) => state.removeAttendanceRecord,
  );
  const selectedEventPK = useEventsStore((state) => state.selectedEventPK);
  const organizations = useOrganizationsStore((state) => state.organizations);
  const loadOrganizations = useOrganizationsStore(
    (state) => state.loadOrganizations,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [isClearAllOpen, setIsClearAllOpen] = useState(false);
  const [recordToDelete, setRecordToDelete] = useState<AttendanceRecord | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(() => {
    // EventSelector already loads these on the scanner page; this is a
    // no-op when loaded and deduped inside the store otherwise.
    void loadOrganizations();
  }, [loadOrganizations]);

  const organizationLabels = useMemo(
    () =>
      new Map(organizations.map((org) => [org.value, org.label])),
    [organizations],
  );

  const totalScansCount = attendanceHistory.length;

  const latestRecord = attendanceHistory[0];
  const latestName = latestRecord ? latestRecord.member.full_name || "Member" : null;

  const query = searchQuery.trim().toLowerCase();
  const filteredRecords = attendanceHistory.filter((item) => {
    if (!query) return true;
    const name = item.member.full_name.toLowerCase();
    const id = item.member.student_id.toLowerCase();
    const course = item.member.course.toLowerCase();
    const department = item.member.department.toLowerCase();
    const organization = organizationLabels.get(
      item.member_organization,
    )?.toLowerCase();

    return (
      name.includes(query) ||
      id.includes(query) ||
      course.includes(query) ||
      department.includes(query) ||
      organization?.includes(query) === true
    );
  });

  const handleRefresh = async () => {
    if (!selectedEventPK) {
      return;
    }

    const { replaceAttendanceForEvent, setAlert } = useAttendanceStore.getState();
    const eventId = selectedEventPK.replace(/^EVENT#/, "");
    setIsRefreshing(true);
    setRefreshError(null);

    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventId)}/checkins?format=json`,
        { cache: "no-store" },
      );
      const data = await readResponseJson(response);
      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "Failed to refresh attendance."),
        );
      }

      const checkIns =
        typeof data === "object" &&
        data !== null &&
        Array.isArray((data as { checkIns?: unknown }).checkIns)
          ? (data as { checkIns: unknown[] }).checkIns
          : null;
      if (!checkIns) {
        throw new Error("Failed to refresh attendance.");
      }

      const records = checkIns
        .map((item) => parseAttendanceRecord(selectedEventPK, item))
        .filter((record): record is AttendanceRecord => record !== null)
        .sort((left, right) => right.timestamp - left.timestamp);

      // Reconciles with any pending local scans not yet returned by the
      // server and clears attendanceLoading.
      replaceAttendanceForEvent(selectedEventPK, records);
    } catch (error) {
      console.error("Failed to refresh attendance:", error);
      setRefreshError(
        requestErrorMessage(
          error,
          "Failed to refresh attendance. Please try again.",
        ),
      );
      setAlert(
        "error",
        requestErrorMessage(
          error,
          "Failed to refresh attendance. Please try again.",
        ),
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleExportCsv = async () => {
    if (!selectedEventPK) {
      return;
    }

    const eventId = selectedEventPK.replace(/^EVENT#/, "");
    setIsExporting(true);
    setExportError(null);

    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventId)}/checkins`,
      );
      if (!response.ok) {
        const data = await readResponseJson(response);
        throw new Error(
          apiErrorMessage(data, "Failed to download attendance CSV."),
        );
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `checkins-${eventId}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(
        requestErrorMessage(
          error,
          "Could not download attendance CSV. Please try again.",
        ),
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleConfirmClearAll = () => {
    clearHistory();
    setIsClearAllOpen(false);
  };

  const handleConfirmDeleteRecord = () => {
    if (recordToDelete) {
      removeAttendanceRecord(recordToDelete.id);
      setRecordToDelete(null);
    }
  };

  const emptyMessage = attendanceLoading
    ? "Loading attendance for this event..."
    : searchQuery
      ? `No students found matching "${searchQuery}"`
      : selectedEventPK
        ? "No records logged for this event yet."
        : "Select an event to load attendance records.";

  return (
    <Card>
      <AlertDialog open={isClearAllOpen} onOpenChange={setIsClearAllOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear Attendance Log?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to clear all {attendanceHistory.length} attendee records from
              this session? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              Cancel
            </AlertDialogClose>
            <Button variant="destructive" size="sm" onClick={handleConfirmClearAll}>
              Yes, Clear All
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={recordToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setRecordToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Attendee?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove{" "}
              <strong className="text-foreground">
                {recordToDelete?.member.full_name || "this attendee"}
              </strong>{" "}
              (
              <span className="font-mono">
                {recordToDelete?.member.student_id || "ID"}
              </span>
              ) from the attendance log?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              Cancel
            </AlertDialogClose>
            <Button variant="destructive" size="sm" onClick={handleConfirmDeleteRecord}>
              Yes, Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CardHeader className="pb-4 border-b">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-sm font-semibold">Attendance Dashboard</CardTitle>
            <CardDescription className="text-xs">
              Live attendee tracking and CSV export
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <Button
              disabled={!selectedEventPK || attendanceLoading}
              loading={isRefreshing}
              onClick={handleRefresh}
              size="sm"
              variant="outline"
            >
              <RefreshCw data-slot="icon" />
              Refresh
            </Button>

            <Button
              disabled={!selectedEventPK || attendanceLoading}
              loading={isExporting}
              onClick={handleExportCsv}
              size="sm"
            >
              Download Attendance CSV
            </Button>

            {attendanceHistory.length > 0 && (
              <Button
                disabled={attendanceLoading}
                variant="outline"
                size="sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setIsClearAllOpen(true)}
              >
                Clear Log
              </Button>
            )}
          </div>
        </div>
        {exportError ? (
          <p className="text-xs text-destructive">{exportError}</p>
        ) : null}
        {refreshError ? (
          <p className="text-xs text-destructive">{refreshError}</p>
        ) : null}
      </CardHeader>

      <CardContent
        aria-busy={attendanceLoading}
        className="flex flex-col gap-5 pt-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 bg-muted/40 border rounded-lg">
            <span className="text-[11px] text-muted-foreground block uppercase font-medium">
              Total Scans
            </span>
            <span className="text-xl font-semibold text-foreground mt-0.5 block font-mono">
              {totalScansCount}
            </span>
            <span className="text-[11px] text-muted-foreground">Total check-in events logged</span>
          </div>

          <div className="p-3.5 bg-muted/40 border rounded-lg">
            <span className="text-[11px] text-muted-foreground block uppercase font-medium">
              Latest Check-in
            </span>
            <span className="text-sm font-semibold text-foreground mt-1 block truncate">
              {latestName || "—"}
            </span>
            <span className="text-[11px] text-muted-foreground font-mono">
              {latestRecord ? latestRecord.scannedAt : "No activity yet"}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Input
              disabled={attendanceLoading}
              size="sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by student name, ID, program, or department..."
            />
            {searchQuery && (
              <button
                disabled={attendanceLoading}
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs font-semibold"
              >
                ✕
              </button>
            )}
          </div>

          <span className="text-xs text-muted-foreground">
            {query ? (
              <>
                Showing <strong className="text-foreground">{filteredRecords.length}</strong> of{" "}
                {attendanceHistory.length} records
              </>
            ) : (
              `${attendanceHistory.length} total logged`
            )}
          </span>
        </div>

        <div className="border rounded-lg overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 text-center">#</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Student ID</TableHead>
                <TableHead>Program</TableHead>
                <TableHead>Organization</TableHead>
                <TableHead className="text-right">Entered</TableHead>
                <TableHead className="text-right">Left</TableHead>
                <TableHead className="w-10 text-center">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {attendanceLoading ? (
                [0, 1, 2, 3].map((row) => (
                  <TableRow key={row}>
                    <TableCell>
                      <Skeleton className="mx-auto size-4" />
                    </TableCell>
                    <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                    <TableCell><Skeleton className="ml-auto h-4 w-14" /></TableCell>
                    <TableCell><Skeleton className="ml-auto h-4 w-14" /></TableCell>
                    <TableCell><Skeleton className="mx-auto size-6" /></TableCell>
                  </TableRow>
                ))
              ) : filteredRecords.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    {emptyMessage}
                  </TableCell>
                </TableRow>
              ) : (
                filteredRecords.map((item, index) => {
                  const name = item.member.full_name || "—";
                  const id = item.member.student_id || "—";
                  const course = item.member.course || "—";
                  const organization =
                    organizationLabels.get(item.member_organization) || "—";

                  return (
                    <TableRow key={item.id} className="group">
                      <TableCell className="text-center text-muted-foreground font-mono text-xs">
                        {index + 1}
                      </TableCell>
                      <TableCell className="font-medium text-foreground">{name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{id}</TableCell>
                      <TableCell className="text-muted-foreground">{course}</TableCell>
                      <TableCell className="text-muted-foreground">{organization}</TableCell>
                      <TableCell className="text-right text-muted-foreground font-mono text-xs">
                        {item.scannedAt}
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground font-mono text-xs">
                        {item.leftAt || "—"}
                      </TableCell>
                      <TableCell className="text-center">
                        <Button
                          disabled={attendanceLoading}
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => setRecordToDelete(item)}
                          className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          title={`Remove ${name}`}
                        >
                          <Trash2 />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
