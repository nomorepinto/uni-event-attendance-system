"use client";

import { useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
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
import { OTPField, OTPFieldInput } from "@/components/ui/otp-field";
import {
  departmentCampuses,
  type SelectOption,
} from "@/lib/departments";
import {
  EXAMPLE_EMAIL_PLACEHOLDER,
  EXAMPLE_FULL_NAME_PLACEHOLDER,
  EXAMPLE_PROGRAM_YEAR_PLACEHOLDER,
  EXAMPLE_STUDENT_NUMBER_PLACEHOLDER,
} from "@/lib/auth-examples";
import {
  MAX_STUDENT_NUMBER_LENGTH,
} from "@/lib/students";
import {
  passwordRules,
  PASSWORD_MIN_LENGTH,
} from "@/lib/member-registration";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";

export type AuthDialogStep =
  | "login"
  | "register"
  | "confirm"
  | "forgot"
  | "reset"
  | "new-password";

type AuthDialogProps = {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  initialStep?: AuthDialogStep;
  // Element to portal into. The landing page points this at its themed host so
  // the dialog picks up the candy-carnival tokens instead of the neutral ones.
  portalContainer?: RefObject<HTMLElement | ShadowRoot | null>;
  // Capacity guard from the landing-page member scan: when the member items
  // exceed the limit, warn and pause new registrations.
  capacityReached?: boolean;
  memberCount?: number;
  memberLimit?: number;
};

const departmentSelectItems: SelectOption[] = departmentCampuses.flatMap(
  (group) =>
    group.departments.map((department) => ({
      label: department,
      value: department,
    })),
);

const stepTitles: Record<AuthDialogStep, string> = {
  login: "Log in to your ticket",
  register: "Register for the concert",
  confirm: "Confirm your email",
  forgot: "Reset your password",
  reset: "Choose a new password",
  "new-password": "Set a new password",
};

// Contact address shown in the post-registration guide for event organizers,
// who must request admin access before their account can be used.
const ORGANIZER_CONTACT_EMAIL = "awsmumakati@gmail.com";

// Temporarily hides the "Register as an event organizer" checkbox on the sign-up
// form. Flip to true to restore it; the organizer submit path and its post
// registration guide below stay intact so nothing else needs to change.
const SHOW_ORGANIZER_SIGNUP = false;

export function AuthDialog({
  onOpenChange,
  open,
  initialStep = "login",
  portalContainer,
  capacityReached = false,
  memberCount = 0,
  memberLimit = 0,
}: AuthDialogProps) {
  const router = useRouter();
  const [step, setStep] = useState<AuthDialogStep>(initialStep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  // The email inputs are controlled, so `email` holds exactly what is typed;
  // requests and copy use the trimmed claim instead.
  const submittedEmail = email.trim();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [session, setSession] = useState("");
  const [department, setDepartment] = useState<SelectOption | null>(null);
  // Bumped to reset uncontrolled Form fields between steps.
  const [formKey, setFormKey] = useState(0);
  // When checked, the register form collects only Cognito details (email +
  // password) and skips the DynamoDB attendee profile fields.
  const [asOrganizer, setAsOrganizer] = useState(false);
  // Drives the next-steps guide shown after an organizer account is created.
  const [organizerDone, setOrganizerDone] = useState(false);

  // Reset step-scoped state when the step changes within one mount. The dialog
  // is remounted (via key) for each open, so only in-session transitions need
  // clearing here. React's render-phase adjustment avoids a cascading effect.
  const [previousStep, setPreviousStep] = useState<AuthDialogStep>(step);
  if (previousStep !== step) {
    setPreviousStep(step);
    setError(null);
    setNotice(null);
    setCode("");
    setAsOrganizer(false);
    setFormKey((current) => current + 1);
  }

  function close() {
    onOpenChange(false);
  }

  async function postLogin(body: Record<string, unknown>) {
    const response = await fetch("/api/auth/login", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    const data = await readResponseJson(response);

    if (!response.ok) {
      if (
        typeof data === "object" &&
        data !== null &&
        (data as { code?: string }).code === "UserNotConfirmedException"
      ) {
        setStep("confirm");
        setNotice(
          "Your email is not confirmed yet. Enter the code we sent to your inbox.",
        );
        return;
      }
      throw new Error(
        apiErrorMessage(data, "Could not log in. Please check your details."),
      );
    }

    const payload =
      typeof data === "object" && data !== null
        ? (data as { challenge?: string; session?: string; redirect?: string })
        : {};

    if (payload.challenge === "NEW_PASSWORD_REQUIRED" && payload.session) {
      setSession(payload.session);
      setStep("new-password");
      return;
    }

    close();
    router.push(payload.redirect ?? "/");
    router.refresh();
  }

  async function handleLoginSubmit(values: Record<string, unknown>) {
    setPassword("");
    await runStep(() =>
      postLogin({
        email: submittedEmail,
        password: String(values.password ?? ""),
      }),
    );
  }

  async function handleRegisterSubmit(values: Record<string, unknown>) {
    // Organizer registration only creates the Cognito account (no DynamoDB
    // profile, no Mapúa-domain rule), so the attendee capacity guard does not
    // apply. On success we show a next-steps guide instead of logging in, since
    // the account has no admin group until a super-admin grants one on /accounts.
    if (asOrganizer) {
      await runStep(async () => {
        const response = await fetch("/api/auth/register", {
          body: JSON.stringify({
            email: submittedEmail,
            password: String(values.password ?? ""),
            accountType: "organizer",
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        const data = await readResponseJson(response);

        if (!response.ok) {
          throw new Error(
            apiErrorMessage(
              data,
              "Could not create your organizer account. Try again.",
            ),
          );
        }

        setPassword("");
        setOrganizerDone(true);
      });
      return;
    }

    // Capacity guard: warn on every register attempt once the member items
    // exceed the limit, and pause sign-ups (do not hit /api/auth/register).
    if (capacityReached) {
      await runStep(async () => {
        throw new Error(
          `Registration is at capacity (${memberCount.toLocaleString()} of ${memberLimit.toLocaleString()} members). New sign-ups are temporarily paused.`,
        );
      });
      return;
    }

    await runStep(async () => {
      const response = await fetch("/api/auth/register", {
        body: JSON.stringify({
          email: submittedEmail,
          password: String(values.password ?? ""),
          full_name: String(values.full_name ?? "").trim(),
          student_id: String(values.student_id ?? "").trim(),
          program_year: String(values.program_year ?? "").trim(),
          department: department?.value ?? "",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "Could not create your account. Try again."),
        );
      }

      const payload = data as { needsConfirmation?: boolean; email?: string };
      // Keep the server-normalized address so later steps send it unchanged.
      const emailValue = String(payload.email ?? submittedEmail).trim();
      setEmail(emailValue);

      if (payload.needsConfirmation) {
        setStep("confirm");
        setNotice("We sent a 6-digit code to your email. Enter it below.");
        return;
      }

      // Auto-login once the account is confirmed (confirmation-disabled pools).
      await postLogin({
        email: emailValue,
        password: String(values.password ?? ""),
      });
    });
  }

  async function handleConfirmSubmit() {
    await runStep(async () => {
      const response = await fetch("/api/auth/confirm", {
        body: JSON.stringify({ email: submittedEmail, code }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "That code was not accepted. Try again."),
        );
      }

      setStep("login");
      setNotice("Email confirmed! You can log in now.");
    });
  }

  async function handleResendCode() {
    await runStep(async () => {
      const response = await fetch("/api/auth/confirm", {
        body: JSON.stringify({ email: submittedEmail, resend: true }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "Could not send a new code. Try again."),
        );
      }

      setNotice("A new confirmation code is on its way.");
    });
  }

  async function handleForgotSubmit() {
    await runStep(async () => {
      const response = await fetch("/api/auth/forgot-password", {
        body: JSON.stringify({ email: submittedEmail }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        const data = await readResponseJson(response);
        throw new Error(
          apiErrorMessage(data, "Could not start the password reset."),
        );
      }

      setStep("reset");
      setNotice("We sent a 6-digit code to your email.");
    });
  }

  async function handleResetSubmit(values: Record<string, unknown>) {
    await runStep(async () => {
      const response = await fetch("/api/auth/reset-password", {
        body: JSON.stringify({
          email: submittedEmail,
          code,
          newPassword: String(values.newPassword ?? ""),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = await readResponseJson(response);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(data, "Could not reset your password. Try again."),
        );
      }

      setStep("login");
      setNotice("Password reset! Log in with your new password.");
    });
  }

  async function handleNewPasswordSubmit(values: Record<string, unknown>) {
    await runStep(() =>
      postLogin({
        email: submittedEmail,
        newPassword: String(values.newPassword ?? ""),
        session,
      }),
    );
  }

  async function runStep(action: () => Promise<void>) {
    setBusy(true);
    setError(null);

    try {
      await action();
    } catch (actionError) {
      setError(
        requestErrorMessage(actionError, "Something went wrong. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-md" portalProps={{ container: portalContainer }}>
        <DialogHeader>
          <DialogTitle>{stepTitles[step]}</DialogTitle>
          <DialogDescription>
            {step === "login" &&
              "Use the email and password you registered with."}
            {step === "register" &&
              "Create your account to get your concert entry QR."}
            {step === "confirm" &&
              `Enter the code sent to ${submittedEmail || "your email"}.`}
            {step === "forgot" && "We will email you a reset code."}
            {step === "reset" && "Enter the code and choose a new password."}
            {step === "new-password" &&
              "An administrator created your account. Set your own password."}
          </DialogDescription>
        </DialogHeader>

        {notice || error ? (
          <div className="flex flex-col gap-2 px-6 pb-2">
            {notice ? (
              <Alert variant="success">
                <AlertDescription>{notice}</AlertDescription>
              </Alert>
            ) : null}
            {error ? (
              <Alert variant="error">
                <AlertDescription role="alert">{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}

        <Fieldset className="contents" disabled={busy}>
          {step === "login" ? (
            <Form
              className="contents"
              key={formKey}
              onFormSubmit={handleLoginSubmit}
            >
              <DialogPanel className="flex flex-col gap-4">
                <EmailField onChange={setEmail} value={email} />
                <Field className="w-full" name="password">
                  <FieldLabel>Password</FieldLabel>
                  <Input
                    autoComplete="current-password"
                    name="password"
                    required
                    type="password"
                  />
                  <FieldError>Enter your password.</FieldError>
                </Field>
              </DialogPanel>
              <DialogFooter>
                <div className="me-auto flex items-center gap-x-4">
                  <Button
                    className="px-0 text-sm"
                    disabled={busy}
                    onClick={() => setStep("forgot")}
                    type="button"
                    variant="link"
                  >
                    Forgot password?
                  </Button>
                  <Button
                    className="px-0 text-sm"
                    disabled={busy}
                    onClick={() => setStep("register")}
                    type="button"
                    variant="link"
                  >
                    No account? Register
                  </Button>
                </div>
                <Button type="submit" loading={busy}>
                  Log in
                </Button>
              </DialogFooter>
            </Form>
          ) : null}

          {step === "register" ? (
            <Form
              className="contents"
              key={formKey}
              onFormSubmit={handleRegisterSubmit}
            >
              <DialogPanel className="flex flex-col gap-4">
                {capacityReached ? (
                  <Alert variant="warning">
                    <AlertDescription>
                      Registration is at capacity ({memberCount.toLocaleString()}{" "}
                      of {memberLimit.toLocaleString()} members). New sign-ups are
                      temporarily paused — please check back later.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <EmailField onChange={setEmail} value={email} />
                {SHOW_ORGANIZER_SIGNUP ? (
                <Field className="w-full" name="account_type">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={asOrganizer}
                      onCheckedChange={(checked) =>
                        setAsOrganizer(Boolean(checked))
                      }
                    />
                    Register as an event organizer
                  </label>
                  {asOrganizer ? (
                    <Alert className="mt-2" variant="error">
                      <AlertDescription>
                        You are registering as an event organizer, not an event
                        attendee.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                </Field>
                ) : null}
                <PasswordFields
                  helper={
                    <PasswordChecklist password={password} />
                  }
                  onPasswordChange={setPassword}
                />
                {!asOrganizer ? (
                  <>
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
                    isItemEqualToValue={(item, value) =>
                      item.value === value?.value
                    }
                    items={departmentSelectItems}
                    onValueChange={(value) => setDepartment(value)}
                    value={department}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select department" />
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      <SelectGroup>
                        {departmentCampuses.map((group) => (
                          <div key={group.campus}>
                            <SelectGroupLabel>{group.campus}</SelectGroupLabel>
                            {group.departments.map((item) => (
                              <SelectItem
                                key={item}
                                value={{ label: item, value: item }}
                              >
                                {item}
                              </SelectItem>
                            ))}
                          </div>
                        ))}
                      </SelectGroup>
                    </SelectPopup>
                  </Select>
                </Field>
                  </>
                ) : null}
              </DialogPanel>
              <DialogFooter>
                <Button
                  className="me-auto px-0 text-sm"
                  disabled={busy}
                  onClick={() => setStep("login")}
                  type="button"
                  variant="link"
                >
                  Already registered? Log in
                </Button>
                <Button type="submit" loading={busy}>
                  Create account
                </Button>
              </DialogFooter>
            </Form>
          ) : null}

          {step === "confirm" ? (
            <>
              <DialogPanel>
                <OtpInput value={code} onChange={setCode} />
              </DialogPanel>
              <DialogFooter>
                <Button
                  className="me-auto px-0 text-sm"
                  disabled={busy}
                  onClick={() => void handleResendCode()}
                  type="button"
                  variant="link"
                >
                  Resend code
                </Button>
                <Button
                  disabled={code.length !== 6}
                  loading={busy}
                  onClick={() => void handleConfirmSubmit()}
                  type="button"
                >
                  Confirm
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {step === "forgot" ? (
            <Form
              className="contents"
              key={formKey}
              onFormSubmit={handleForgotSubmit}
            >
              <DialogPanel className="flex flex-col gap-4">
                <EmailField
                  error="Enter the email you registered with."
                  onChange={setEmail}
                  value={email}
                />
                <Alert variant="warning">
                  <AlertDescription>
                    Password resets are still under construction, so your 6-digit
                    code may not arrive. If it doesn&apos;t, please approach the
                    registration table and we&apos;ll reset your password for you
                    on the spot.
                  </AlertDescription>
                </Alert>
              </DialogPanel>
              <DialogFooter>
                <Button
                  className="me-auto px-0 text-sm"
                  disabled={busy}
                  onClick={() => setStep("login")}
                  type="button"
                  variant="link"
                >
                  Back to login
                </Button>
                <Button type="submit" loading={busy}>
                  Send reset code
                </Button>
              </DialogFooter>
            </Form>
          ) : null}

          {step === "reset" ? (
            <Form
              className="contents"
              key={formKey}
              onFormSubmit={handleResetSubmit}
            >
              <DialogPanel className="flex flex-col gap-4">
                <OtpInput value={code} onChange={setCode} />
                <PasswordFields
                  label="New password"
                  name="newPassword"
                  onPasswordChange={setNewPassword}
                  helper={
                    <PasswordChecklist password={newPassword} />
                  }
                />
              </DialogPanel>
              <DialogFooter>
                <Button
                  className="me-auto px-0 text-sm"
                  disabled={busy}
                  onClick={() => void handleResendCode()}
                  type="button"
                  variant="link"
                >
                  Resend code
                </Button>
                <Button type="submit" loading={busy}>
                  Reset password
                </Button>
              </DialogFooter>
            </Form>
          ) : null}

          {step === "new-password" ? (
            <Form
              className="contents"
              key={formKey}
              onFormSubmit={handleNewPasswordSubmit}
            >
              <DialogPanel className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  Signed in as{" "}
                  <strong className="text-foreground">{submittedEmail}</strong>
                </p>
                <PasswordFields
                  label="New password"
                  name="newPassword"
                  onPasswordChange={setNewPassword}
                  helper={
                    <PasswordChecklist password={newPassword} />
                  }
                />
              </DialogPanel>
              <DialogFooter>
                <Button type="submit" loading={busy}>
                  Save password &amp; log in
                </Button>
              </DialogFooter>
            </Form>
          ) : null}

          {step !== "login" && step !== "register" ? (
            <DialogClose
              render={
                <Button
                  className="mx-6 mt-1 mb-6 self-start"
                  disabled={busy}
                  type="button"
                  variant="ghost"
                />
              }
            >
              Cancel
            </DialogClose>
          ) : null}
        </Fieldset>
      </DialogPopup>
    </Dialog>

      <AlertDialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setOrganizerDone(false);
            close();
          }
        }}
        open={organizerDone}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              You&apos;re registered as an event organizer
            </AlertDialogTitle>
            <AlertDialogDescription>
              Your account is created. Follow these steps to start using it:
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ol className="flex flex-col gap-2 px-6 pb-4 text-sm">
            <li>
              Email{" "}
              <strong className="text-foreground">
                {ORGANIZER_CONTACT_EMAIL}
              </strong>{" "}
              with your organization email and the name of your
              organization/acronym.
            </li>
            <li>Wait for admin access.</li>
            <li>Your account is now usable.</li>
          </ol>
          <AlertDialogFooter>
            <AlertDialogClose
              render={<Button type="button" variant="outline" />}
            >
              Got it
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function EmailField({
  error = "Enter a valid email address.",
  onChange,
  value,
}: {
  error?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <Field className="w-full" name="email">
      <FieldLabel>Email</FieldLabel>
      <Input
        autoComplete="email"
        name="email"
        onChange={(event) => onChange(event.target.value)}
        placeholder={EXAMPLE_EMAIL_PLACEHOLDER}
        required
        type="email"
        value={value}
      />
      <FieldError>{error}</FieldError>
    </Field>
  );
}

function PasswordFields({
  label = "Password",
  name = "password",
  autoComplete = "new-password",
  helper,
  onPasswordChange,
}: {
  label?: string;
  name?: string;
  autoComplete?: string;
  helper?: React.ReactNode;
  onPasswordChange: (value: string) => void;
}) {
  return (
    <Field className="w-full" name={name}>
      <FieldLabel>{label}</FieldLabel>
      <Input
        autoComplete={autoComplete}
        name={name}
        onChange={(event) => onPasswordChange(event.target.value)}
        required
        type="password"
      />
      <FieldError>Enter a password.</FieldError>
      {helper}
    </Field>
  );
}

function PasswordChecklist({ password }: { password: string }) {
  const rules = passwordRules(password);

  return (
    <FieldDescription render={<div />}>
      <span>
        Minimum {PASSWORD_MIN_LENGTH} characters with upper and lower case, a
        number, and a special character:
      </span>
      <ul className="grid gap-0.5">
        {rules.map((rule) => (
          <li
            className={rule.met ? "text-success" : "text-muted-foreground"}
            key={rule.label}
          >
            {rule.met ? "✓" : "○"} {rule.label}
          </li>
        ))}
      </ul>
    </FieldDescription>
  );
}

function OtpInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <OTPField length={6} name="code" onValueChange={onChange} value={value}>
      {Array.from({ length: 6 }).map((_, index) => (
        <OTPFieldInput key={index} />
      ))}
    </OTPField>
  );
}
