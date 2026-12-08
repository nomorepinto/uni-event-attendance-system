"use client";

import Image from "next/image";
import { useEffect, useState, type Ref } from "react";
import { AsyncLoadingOverlay } from "@/components/AsyncLoadingOverlay";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectGroup,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  NO_ORGANIZATION_VALUE,
  noOrganizationOption,
  type OrganizationOption,
} from "@/lib/organizations";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";
import { useOrganizationsStore } from "@/store/useOrganizationsStore";

type QrCodePreviewProps = {
  dataUrl: string;
  studentId: string;
  organization?: OrganizationOption | null;
  editable?: boolean;
  isGuest?: boolean;
  ref?: Ref<HTMLDivElement>;
};

export function QrCodePreview({
  dataUrl,
  studentId,
  organization = null,
  editable = false,
  isGuest = false,
  ref,
}: QrCodePreviewProps) {
  if (!editable) {
    return (
      <StaticQrCodePreview
        dataUrl={dataUrl}
        isGuest={isGuest}
        organization={organization}
        ref={ref}
        studentId={studentId}
      />
    );
  }

  return (
    <OrganizationQrCodePreview
      currentOrganization={organization?.value ?? ""}
      dataUrl={dataUrl}
      ref={ref}
      studentId={studentId}
    />
  );
}

function StaticQrCodePreview({
  dataUrl,
  studentId,
  organization,
  isGuest,
  ref,
}: {
  dataUrl: string;
  studentId: string;
  organization: OrganizationOption | null;
  isGuest: boolean;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-4 px-6 pb-6 pt-2"
      ref={ref}
    >
      <p className="text-center text-sm text-muted-foreground">
        Representing:{" "}
        <strong className="text-foreground">
          {organization?.label ?? "No organization"}
        </strong>
      </p>
      <Image
        alt={`Student QR Code for ${studentId}`}
        className="h-64 w-64 rounded-md border object-contain shadow-sm"
        height={256}
        src={dataUrl}
        unoptimized
        width={256}
      />
      <p className="mt-2 text-center text-xs text-muted-foreground">
        Right-click (or long press) and save this QR code image. You will need
        it to scan in at events.
      </p>
      {isGuest ? (
        <Alert variant="warning">
          <AlertTitle>Screenshot this QR code now</AlertTitle>
          <AlertDescription>
            Lost guest codes cannot be reissued or retrieved, and attendance
            will not be counted.
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function representedOrganizationValue(organizationId: string): string {
  const value = organizationId.trim();
  return value || NO_ORGANIZATION_VALUE;
}

function OrganizationQrCodePreview({
  dataUrl,
  studentId,
  currentOrganization,
  ref,
}: {
  dataUrl: string;
  studentId: string;
  currentOrganization: string;
  ref?: Ref<HTMLDivElement>;
}) {
  const [selectedOrganization, setSelectedOrganization] = useState(() =>
    representedOrganizationValue(currentOrganization),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const registryOrganizations = useOrganizationsStore(
    (state) => state.organizations,
  );
  const organizationsError = useOrganizationsStore(
    (state) => state.organizationsError,
  );
  const organizationsLoading = useOrganizationsStore(
    (state) => state.organizationsLoading,
  );
  const loadOrganizations = useOrganizationsStore(
    (state) => state.loadOrganizations,
  );
  const availableOrganizations = [
    noOrganizationOption,
    ...registryOrganizations,
  ];
  const selectedItem =
    availableOrganizations.find(
      (item) => item.value === selectedOrganization,
    ) ?? null;

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);

  async function handleOrganizationChange(value: string | null) {
    if (!value || value === selectedOrganization) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch("/api/member", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_id: studentId,
          organization_id: value === NO_ORGANIZATION_VALUE ? null : value,
        }),
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(
            data,
            "Could not update the represented organization.",
          ),
        );
      }

      setSelectedOrganization(value);
    } catch (updateError) {
      setError(
        requestErrorMessage(
          updateError,
          "Could not update the represented organization. Please try again.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="flex flex-col items-center justify-center gap-4 px-6 pb-6 pt-2"
      ref={ref}
    >
      <Field aria-busy={saving} className="relative w-full max-w-sm">
        {saving ? (
          <AsyncLoadingOverlay
            className="-inset-2"
            label="Updating organization..."
          />
        ) : null}
        <FieldLabel>Representing organization</FieldLabel>
        {organizationsLoading && !registryOrganizations.length ? (
          <Skeleton
            aria-label="Loading organizations"
            className="h-9 w-full"
            role="status"
          />
        ) : (
          <Select
            disabled={saving || Boolean(organizationsError)}
            isItemEqualToValue={(item, value) => item.value === value?.value}
            items={availableOrganizations}
            onValueChange={(value) => {
              void handleOrganizationChange(value?.value ?? null);
            }}
            value={selectedItem}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select an organization" />
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value={noOrganizationOption}>
                  {noOrganizationOption.label}
                </SelectItem>
                {registryOrganizations.map((item) => (
                  <SelectItem key={item.value} value={item}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectPopup>
          </Select>
        )}
        <FieldDescription>
          {organizationsError ? (
            <span className="flex flex-wrap items-center gap-2" role="alert">
              <span>{organizationsError}</span>
              <Button
                disabled={organizationsLoading || saving}
                onClick={() => void loadOrganizations(true)}
                size="sm"
                type="button"
                variant="outline"
              >
                Retry
              </Button>
            </span>
          ) : error ? (
            error
          ) : saving ? (
            "Updating organization..."
          ) : selectedOrganization === null ? (
            "Select the organization represented for attendance."
          ) : selectedOrganization === NO_ORGANIZATION_VALUE ? (
            "Attendance will not represent an organization."
          ) : (
            "Attendance will be recorded under this organization."
          )}
        </FieldDescription>
      </Field>
      <Image
        alt={`Student QR Code for ${studentId}`}
        className="h-64 w-64 rounded-md border object-contain shadow-sm"
        height={256}
        src={dataUrl}
        unoptimized
        width={256}
      />
      <p className="mt-2 text-center text-xs text-muted-foreground">
        Right-click (or long press) and save this QR code image. You will need
        it to scan in at events.
      </p>
    </div>
  );
}
