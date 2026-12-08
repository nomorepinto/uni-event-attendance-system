"use client";

import { useEffect, useState } from "react";
import { CircleAlertIcon } from "lucide-react";
import { AsyncLoadingOverlay } from "@/components/AsyncLoadingOverlay";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Fieldset } from "@/components/ui/fieldset";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectGroup,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToastProvider, toastManager } from "@/components/ui/toast";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";
import {
  parseAttendanceEvent,
  type AttendanceEvent,
  useEventsStore,
} from "@/store/useEventsStore";
import { useOrganizationsStore } from "@/store/useOrganizationsStore";

function eventFromResponse(value: unknown): AttendanceEvent | null {
  return parseAttendanceEvent(value);
}

type AddEventFormProps = {
  // Organization admins create events only for their assigned organization:
  // the org selector is hidden and the submission is pinned to that org.
  isOrganizationAdmin?: boolean;
  lockedOrganizationId?: string | null;
};

export function AddEventForm({
  isOrganizationAdmin = false,
  lockedOrganizationId = null,
}: AddEventFormProps) {
  const [formKey, setFormKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState<
    string | null
  >(null);
  const addEvent = useEventsStore((state) => state.addEvent);
  const organizations = useOrganizationsStore((state) => state.organizations);
  const organizationsError = useOrganizationsStore(
    (state) => state.organizationsError,
  );
  const organizationsLoading = useOrganizationsStore(
    (state) => state.organizationsLoading,
  );
  const loadOrganizations = useOrganizationsStore(
    (state) => state.loadOrganizations,
  );

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);

  // Organization admins are pinned to their assigned org; the selection is
  // derived from the lock rather than mirrored into state (no cascading render).
  const effectiveOrganizationId = isOrganizationAdmin
    ? lockedOrganizationId
    : selectedOrganizationId;
  const selectedOrganization =
    organizations.find(
      (organization) => organization.value === effectiveOrganizationId,
    ) ?? null;

  async function handleFormSubmit(formValues: Record<string, unknown>) {
    const name = String(formValues.name ?? "").trim();
    const description = String(formValues.description ?? "").trim();
    const organization = effectiveOrganizationId ?? "";

    if (!name || !description) {
      toastManager.add({
        type: "error",
        title: "Required fields are empty",
        description: "Enter an event name and description before submitting.",
      });
      return;
    }

    if (!organization) {
      toastManager.add({
        type: "error",
        title: "Select an organization",
        description: "Choose an organization before creating the event.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, organization }),
      });
      const data = await readResponseJson(response);
      const event =
        typeof data === "object" && data !== null && "event" in data
          ? eventFromResponse(data.event)
          : null;

      if (response.ok && event) {
        addEvent(event);
        setSelectedOrganizationId(
          isOrganizationAdmin ? lockedOrganizationId : null,
        );
        toastManager.add({
          type: "success",
          title: "Event added",
          description: `${event.name} · ${event.PK}`,
        });
        setFormKey((current) => current + 1);
      } else {
        toastManager.add({
          type: "error",
          title: "Failed to create event",
          description: apiErrorMessage(
            data,
            "An unexpected error occurred. Please try again.",
          ),
        });
      }
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Failed to create event",
        description: requestErrorMessage(
          error,
          "Could not create the event. Please try again.",
        ),
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ToastProvider position="bottom-right">
      <Card aria-busy={submitting} className="relative w-full">
        {submitting ? <AsyncLoadingOverlay label="Creating event..." /> : null}
        <CardHeader>
          <CardTitle>Event details</CardTitle>
          <CardDescription>
            Create an event so scanner check-ins can be tied to a session.
          </CardDescription>
        </CardHeader>
        <Form
          key={formKey}
          className="contents"
          onFormSubmit={handleFormSubmit}
        >
          <Fieldset className="contents" disabled={submitting}>
          <CardPanel className="flex flex-col gap-4">
            <Field className="w-full" name="organization">
              <FieldLabel>Organization</FieldLabel>
              {isOrganizationAdmin && !lockedOrganizationId ? (
                <Alert variant="warning">
                  <CircleAlertIcon />
                  <AlertTitle>No organization assigned</AlertTitle>
                  <AlertDescription>
                    This account is not linked to an organization yet. Contact
                    the administrator before creating events.
                  </AlertDescription>
                </Alert>
              ) : isOrganizationAdmin ? (
                <div className="flex min-h-9 items-center">
                  <Badge variant="secondary">
                    {selectedOrganization?.label ?? "Your organization"}
                  </Badge>
                </div>
              ) : organizationsLoading ? (
                <Skeleton
                  aria-label="Loading organizations"
                  className="h-9 w-full"
                  role="status"
                />
              ) : (
                <Select
                disabled={organizationsLoading || Boolean(organizationsError)}
                isItemEqualToValue={(item, value) =>
                  item.value === value?.value
                }
                items={organizations}
                onValueChange={(value) =>
                  setSelectedOrganizationId(value?.value ?? null)
                }
                required
                value={selectedOrganization}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select an organization" />
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectGroup>
                    {organizations.map((organization) => (
                      <SelectItem
                        key={organization.value}
                        value={organization}
                      >
                        {organization.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectPopup>
                </Select>
              )}
              {organizationsError ? (
                <div
                  className="flex flex-wrap items-center gap-2 text-destructive-foreground text-xs"
                  role="alert"
                >
                  <span>{organizationsError}</span>
                  <Button
                    disabled={organizationsLoading}
                    onClick={() => void loadOrganizations(true)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
              <FieldError>Please select an organization.</FieldError>
            </Field>

            <Field className="w-full" name="name">
              <FieldLabel>Name</FieldLabel>
              <Input
                autoComplete="off"
                name="name"
                placeholder="Example: AWS Arcus Kickoff"
                required
                type="text"
              />
              <FieldError>Please enter an event name.</FieldError>
            </Field>

            <Field className="w-full" name="description">
              <FieldLabel>Description</FieldLabel>
              <Textarea
                name="description"
                placeholder="Example: Opening ceremony and member check-in"
                required
              />
              <FieldError>Please enter an event description.</FieldError>
            </Field>
          </CardPanel>
          <CardFooter className="justify-end gap-2">
            <Button
              disabled={submitting}
              onClick={() =>
                setSelectedOrganizationId(
                  isOrganizationAdmin ? lockedOrganizationId : null,
                )
              }
              type="reset"
              variant="ghost"
            >
              Clear
            </Button>
            <Button
              disabled={submitting || (isOrganizationAdmin && !lockedOrganizationId)}
              loading={submitting}
              type="submit"
            >
              Add event
            </Button>
          </CardFooter>
          </Fieldset>
        </Form>
      </Card>
    </ToastProvider>
  );
}
