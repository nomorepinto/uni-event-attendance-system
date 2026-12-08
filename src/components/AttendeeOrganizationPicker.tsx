"use client";

import { useState } from "react";
import { AsyncLoadingOverlay } from "@/components/AsyncLoadingOverlay";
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

type PickerProps = {
  organizations: OrganizationOption[];
  currentOrganizationId: string;
};

/**
 * Lets the attendee pick which organization their attendance represents.
 * The PATCH endpoint keys the update off the session, so no member id is
 * sent — only the chosen organization.
 */
export function AttendeeOrganizationPicker({
  organizations,
  currentOrganizationId,
}: PickerProps) {
  const [selected, setSelected] = useState<OrganizationOption>(() =>
    organizations.find(
      (organization) => organization.value === currentOrganizationId,
    ) ?? noOrganizationOption,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = [noOrganizationOption, ...organizations];

  async function handleChange(value: OrganizationOption | null) {
    if (!value || value.value === selected.value) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch("/api/member", {
        body: JSON.stringify({
          organization_id: value.value === NO_ORGANIZATION_VALUE ? null : value.value,
        }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "Could not update the represented organization."),
        );
      }

      setSelected(value);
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
    <Field aria-busy={saving} className="relative w-full">
      {saving ? (
        <AsyncLoadingOverlay
          className="-inset-2"
          label="Updating organization..."
        />
      ) : null}
      <FieldLabel>Representing organization</FieldLabel>
      <Select
        disabled={saving}
        isItemEqualToValue={(item, value) => item.value === value?.value}
        items={available}
        onValueChange={(value) => void handleChange(value)}
        value={selected}
      >
        <SelectTrigger>
          <SelectValue placeholder="Select an organization" />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          <SelectGroup>
            {available.map((organization) => (
              <SelectItem key={organization.value} value={organization}>
                {organization.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectPopup>
      </Select>
      <FieldDescription>
        {error ? (
          <span className="flex flex-wrap items-center gap-2" role="alert">
            <span>{error}</span>
          </span>
        ) : selected.value === NO_ORGANIZATION_VALUE ? (
          "Attendance will not represent an organization."
        ) : (
          "Attendance will be recorded under this organization."
        )}
      </FieldDescription>
    </Field>
  );
}
