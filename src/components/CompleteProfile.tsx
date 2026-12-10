"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { departmentCampuses } from "@/lib/departments";
import {
  EXAMPLE_FULL_NAME_PLACEHOLDER,
  EXAMPLE_PROGRAM_YEAR_PLACEHOLDER,
  EXAMPLE_STUDENT_NUMBER_PLACEHOLDER,
} from "@/lib/auth-examples";
import { MAX_STUDENT_NUMBER_LENGTH } from "@/lib/students";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";

type DepartmentOption = { label: string; value: string };

const noDepartment: DepartmentOption = { label: "No department", value: "" };

/**
 * Shown when a signed-in account has no DynamoDB profile yet (for example an
 * account an administrator created). Posting creates the member item keyed by
 * the account email, which is what the QR ticket encodes.
 */
export function CompleteProfile({
  email,
  reRegister = false,
}: {
  email: string;
  // When true, the account exists but its stored student details are missing
  // (e.g. cleared), so this is a re-registration rather than a first-time setup.
  reRegister?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [department, setDepartment] = useState<DepartmentOption>(noDepartment);

  async function handleSubmit(values: Record<string, unknown>) {
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/member/profile", {
        body: JSON.stringify({
          full_name: String(values.full_name ?? "").trim(),
          student_id: String(values.student_id ?? "").trim(),
          program_year: String(values.program_year ?? "").trim(),
          department: department.value,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "Could not save your profile. Try again."),
        );
      }

      router.refresh();
    } catch (submitError) {
      setError(
        requestErrorMessage(
          submitError,
          "Could not save your profile. Please try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto w-full max-w-xl">
      <CardHeader>
        <CardTitle>
          {reRegister ? "Re-register your details" : "Complete your profile"}
        </CardTitle>
        <CardDescription>
          {reRegister
            ? `We could not find saved student details for ${email}. Please re-enter them so the gate scanners can recognise your QR ticket.`
            : "Your account exists, but the gate scanners need your student details before they can recognise your QR ticket."}
        </CardDescription>
      </CardHeader>
      <Form onFormSubmit={handleSubmit}>
        <Fieldset disabled={busy}>
          <CardPanel className="flex flex-col gap-4">
            {error ? (
              <Alert variant="error">
                <AlertDescription role="alert">{error}</AlertDescription>
              </Alert>
            ) : null}
            <Field className="w-full" name="full_name">
              <FieldLabel>Student name</FieldLabel>
              <Input
                autoComplete="name"
                name="full_name"
                placeholder={EXAMPLE_FULL_NAME_PLACEHOLDER}
                required
              />
              <FieldError>Enter your full name.</FieldError>
            </Field>
            <Field className="w-full" name="student_id">
              <FieldLabel>Student number</FieldLabel>
              <Input
                inputMode="numeric"
                maxLength={MAX_STUDENT_NUMBER_LENGTH}
                name="student_id"
                placeholder={EXAMPLE_STUDENT_NUMBER_PLACEHOLDER}
                required
                type="text"
              />
              <FieldError>
                Enter your student number (max {MAX_STUDENT_NUMBER_LENGTH}{" "}
                characters).
              </FieldError>
            </Field>
            <Field className="w-full" name="program_year">
              <FieldLabel>Program year</FieldLabel>
              <Input
                name="program_year"
                placeholder={EXAMPLE_PROGRAM_YEAR_PLACEHOLDER}
                required
              />
              <FieldError>Enter your program and year level.</FieldError>
            </Field>
            <Field className="w-full" name="department">
              <FieldLabel>Department (optional)</FieldLabel>
              <Select
                isItemEqualToValue={(item, value) => item.value === value?.value}
                items={[noDepartment, ...departmentCampuses.flatMap((group) =>
                  group.departments.map((name) => ({ label: name, value: name })),
                )]}
                onValueChange={(value) => setDepartment(value ?? noDepartment)}
                value={department}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select department" />
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value={noDepartment}>{noDepartment.label}</SelectItem>
                    {departmentCampuses.map((group) => (
                      <div key={group.campus}>
                        <SelectGroupLabel>{group.campus}</SelectGroupLabel>
                        {group.departments.map((name) => (
                          <SelectItem
                            key={name}
                            value={{ label: name, value: name }}
                          >
                            {name}
                          </SelectItem>
                        ))}
                      </div>
                    ))}
                  </SelectGroup>
                </SelectPopup>
              </Select>
            </Field>
          </CardPanel>
          <CardFooter className="justify-end">
            <Button loading={busy} type="submit">
              Save profile
            </Button>
          </CardFooter>
        </Fieldset>
      </Form>
    </Card>
  );
}
