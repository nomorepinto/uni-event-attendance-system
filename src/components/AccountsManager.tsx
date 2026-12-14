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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Fieldset } from "@/components/ui/fieldset";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToastProvider, toastManager } from "@/components/ui/toast";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SelectOption } from "@/lib/departments";
import type { OrganizationOption } from "@/lib/organizations";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";
import { useOrganizationsStore } from "@/store/useOrganizationsStore";
import {
  useAccountsStore,
  type AccountAdmin,
} from "@/store/useAccountsStore";

type AdminRow = AccountAdmin;

const roleOptions: SelectOption[] = [
  { label: "Organization admin", value: "admin" },
  { label: "Super admin", value: "super-admin" },
];

export function AccountsManager() {
  const admins = useAccountsStore((state) => state.admins);
  const superAdmins = useAccountsStore((state) => state.superAdmins);
  const accountsError = useAccountsStore((state) => state.accountsError);
  const accountsLoading = useAccountsStore((state) => state.accountsLoading);
  const accountsLoaded = useAccountsStore((state) => state.accountsLoaded);
  const loadAccounts = useAccountsStore((state) => state.loadAccounts);
  // Show the skeleton until the first successful load resolves so an empty
  // registry never flashes before the data arrives.
  const loading = accountsLoading || !accountsLoaded;
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [roleOption, setRoleOption] = useState<SelectOption>(roleOptions[0]);
  const [addFormKey, setAddFormKey] = useState(0);

  const organizations = useOrganizationsStore((state) => state.organizations);
  const loadOrganizations = useOrganizationsStore(
    (state) => state.loadOrganizations,
  );

  useEffect(() => {
    void loadAccounts();
    void loadOrganizations();
  }, [loadAccounts, loadOrganizations]);

  async function handleAdd(formValues: Record<string, unknown>) {
    const email = String(formValues.email ?? "").trim().toLocaleLowerCase("en-US");

    if (!email) {
      setAddError("Enter the account email to grant access.");
      return;
    }
    if (!roleOption.value) {
      setAddError("Choose which access to grant.");
      return;
    }

    setAddBusy(true);
    setAddError(null);

    try {
      const response = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role: roleOption.value }),
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(apiErrorMessage(data, "Could not grant access."));
      }

      toastManager.add({
        type: "success",
        title: "Access granted",
        description: `${email} is now ${roleOption.label.toLowerCase()}.`,
      });
      setAddFormKey((current) => current + 1);
      await loadAccounts(true);
    } catch (error) {
      setAddError(
        requestErrorMessage(error, "Could not grant access. Please try again."),
      );
    } finally {
      setAddBusy(false);
    }
  }

  async function handleAssign(
    admin: AdminRow,
    organizationId: string,
    organizationLabel: string,
  ) {
    try {
      const response = await fetch("/api/organizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: organizationId,
          assigned_email: admin.email,
        }),
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        toastManager.add({
          type: "error",
          title: "Could not assign organization",
          description: apiErrorMessage(data, "Please try again."),
        });
        return;
      }

      toastManager.add({
        type: "success",
        title: "Organization assigned",
        description: `${admin.email} → ${organizationLabel}`,
      });
      await Promise.all([loadAccounts(true), loadOrganizations(true)]);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Could not assign organization",
        description: requestErrorMessage(
          error,
          "Could not reach the server. Please try again.",
        ),
      });
    }
  }

  async function handleClear(admin: AdminRow) {
    if (!admin.organizationId) {
      return;
    }

    try {
      const response = await fetch("/api/organizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: admin.organizationId,
          assigned_email: "",
        }),
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        toastManager.add({
          type: "error",
          title: "Could not clear assignment",
          description: apiErrorMessage(data, "Please try again."),
        });
        return;
      }

      toastManager.add({
        type: "success",
        title: "Assignment cleared",
        description: admin.email,
      });
      await Promise.all([loadAccounts(true), loadOrganizations(true)]);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Could not clear assignment",
        description: requestErrorMessage(
          error,
          "Could not reach the server. Please try again.",
        ),
      });
    }
  }

  const orgOptions: OrganizationOption[] = organizations;

  return (
    <ToastProvider position="bottom-right">
      <div className="flex flex-col gap-10">
        <Card aria-busy={addBusy} className="relative">
          {addBusy ? <AsyncLoadingOverlay label="Granting access..." /> : null}
          <CardHeader>
            <CardTitle>Grant access</CardTitle>
            <CardDescription>
              Add an existing account (by email) to the admin or super-admin
              group. The account must already be registered in this system.
            </CardDescription>
          </CardHeader>
          <Form
            className="contents"
            key={addFormKey}
            onFormSubmit={handleAdd}
          >
            <Fieldset className="contents" disabled={addBusy}>
              <CardPanel className="flex flex-col gap-4">
                <Field className="w-full" name="email">
                  <FieldLabel>Account email</FieldLabel>
                  <Input
                    autoComplete="off"
                    name="email"
                    placeholder="organizer@example.com"
                    required
                    type="email"
                  />
                  <FieldError>Enter the email of a registered account.</FieldError>
                </Field>
                <Field className="w-full" name="role">
                  <FieldLabel>Access level</FieldLabel>
                  <Select
                    isItemEqualToValue={(item, value) =>
                      item.value === value?.value
                    }
                    items={roleOptions}
                    onValueChange={(value) =>
                      setRoleOption(value ?? roleOptions[0])
                    }
                    value={roleOption}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Choose access level" />
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {roleOptions.map((option) => (
                        <SelectItem key={String(option.value)} value={option}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <FieldDescription>
                    Organization admins are scoped to one organization; super
                    admins are unrestricted.
                  </FieldDescription>
                </Field>
              </CardPanel>
              <CardFooter className="justify-end">
                <Button disabled={addBusy} loading={addBusy} type="submit">
                  Grant access
                </Button>
              </CardFooter>
            </Fieldset>
          </Form>
        </Card>

        {addError ? (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertTitle>Could not grant access</AlertTitle>
            <AlertDescription>{addError}</AlertDescription>
          </Alert>
        ) : null}

        <Card aria-busy={loading} className="relative">
          {loading ? <AsyncLoadingOverlay label="Loading accounts..." /> : null}
          <CardHeader>
            <CardTitle>Organization admins</CardTitle>
            <CardDescription>
              Accounts in the admin group and the organization each is locked to.
            </CardDescription>
          </CardHeader>
          <CardPanel>
            {accountsError ? (
              <Alert variant="error">
                <CircleAlertIcon />
                <AlertTitle>Could not load accounts</AlertTitle>
                <AlertDescription className="flex flex-wrap items-center gap-2">
                  <span>{accountsError}</span>
                  <Button
                    disabled={loading}
                    onClick={() => void loadAccounts(true)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Organization</TableHead>
                    <TableHead className="min-w-48">Assign</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {admins.map((admin) => (
                    <AdminTableRow
                      admin={admin}
                      disabled={loading}
                      key={admin.email}
                      onAssign={handleAssign}
                      orgOptions={orgOptions}
                      onClear={handleClear}
                    />
                  ))}
                  {!loading && admins.length === 0 ? (
                    <TableRow>
                      <TableCell
                        className="py-8 text-center text-muted-foreground"
                        colSpan={3}
                      >
                        No organization admin accounts yet.
                      </TableCell>
                    </TableRow>
                  ) : null}
                  {loading
                    ? [0, 1, 2].map((row) => (
                        <TableRow key={row}>
                          <TableCell>
                            <Skeleton className="h-4 w-2/3" />
                          </TableCell>
                          <TableCell>
                            <Skeleton className="h-4 w-2/3" />
                          </TableCell>
                          <TableCell>
                            <Skeleton className="h-8 w-full" />
                          </TableCell>
                        </TableRow>
                      ))
                    : null}
                </TableBody>
              </Table>
            )}
          </CardPanel>
        </Card>

        <Card aria-busy={loading} className="relative">
          <CardHeader>
            <CardTitle>Super admins</CardTitle>
            <CardDescription>
              Accounts with unrestricted access to every organization.
            </CardDescription>
          </CardHeader>
          <CardPanel>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {superAdmins.map((superAdmin) => (
                  <TableRow key={superAdmin.email}>
                    <TableCell className="font-mono text-sm">
                      {superAdmin.email}
                    </TableCell>
                  </TableRow>
                ))}
                {!loading && superAdmins.length === 0 ? (
                  <TableRow>
                    <TableCell
                      className="py-8 text-center text-muted-foreground"
                      colSpan={1}
                    >
                      No super admin accounts.
                    </TableCell>
                  </TableRow>
                ) : null}
                {loading
                  ? [0, 1].map((row) => (
                      <TableRow key={row}>
                        <TableCell>
                          <Skeleton className="h-4 w-1/2" />
                        </TableCell>
                      </TableRow>
                    ))
                  : null}
              </TableBody>
            </Table>
          </CardPanel>
        </Card>
      </div>
    </ToastProvider>
  );
}

function AdminTableRow({
  admin,
  disabled,
  onAssign,
  onClear,
  orgOptions,
}: {
  admin: AdminRow;
  disabled: boolean;
  onAssign: (
    admin: AdminRow,
    organizationId: string,
    organizationLabel: string,
  ) => Promise<void>;
  onClear: (admin: AdminRow) => Promise<void>;
  orgOptions: OrganizationOption[];
}) {
  const selectItems: SelectOption[] = orgOptions.map((organization) => ({
    label: organization.label,
    value: organization.value,
  }));
  const currentValue: SelectOption | null = admin.organizationId
    ? {
        label: admin.organizationLabel ?? admin.organizationId,
        value: admin.organizationId,
      }
    : null;

  return (
    <TableRow>
      <TableCell className="font-mono text-sm">{admin.email}</TableCell>
      <TableCell>
        {admin.organizationLabel ? (
          <Badge variant="info">{admin.organizationLabel}</Badge>
        ) : (
          <span className="text-muted-foreground">Unassigned</span>
        )}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Select
            disabled={disabled}
            isItemEqualToValue={(item, value) => item.value === value?.value}
            items={selectItems}
            onValueChange={(value) => {
              if (value?.value) {
                void onAssign(admin, String(value.value), value.label);
              }
            }}
            value={currentValue}
          >
            <SelectTrigger size="sm">
              <SelectValue placeholder="Select organization" />
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {selectItems.map((option) => (
                <SelectItem key={String(option.value)} value={option}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {admin.organizationId ? (
            <Button
              disabled={disabled}
              onClick={() => void onClear(admin)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Clear
            </Button>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  );
}
