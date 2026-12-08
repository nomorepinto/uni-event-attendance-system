"use client";

import { useEffect, useRef, useState } from "react";
import { AuthDialog, type AuthDialogStep } from "@/components/AuthDialog";
import { Button } from "@/components/ui/button";
import {
  openAuthDialog,
  subscribeToAuthDialog,
} from "@/components/auth-dialog-bus";

/** Header buttons shown to logged-out visitors on the landing page. */
export function LandingAuthActions() {
  return (
    <div className="flex items-center gap-2">
      <Button onClick={() => openAuthDialog("login")} size="sm" variant="outline">
        Log in
      </Button>
      <Button onClick={() => openAuthDialog("register")} size="sm">
        Register
      </Button>
    </div>
  );
}

/**
 * The single AuthDialog instance for the landing page. Header buttons and
 * concert CTAs open it through the tiny pub/sub bus. The key remount gives
 * every open a fresh state machine.
 *
 * The dialog portals out of the page, so it is pointed at an empty
 * .candy-theme host: the portaled form inherits the landing palette instead of
 * the neutral app tokens.
 */
export function AuthDialogMount() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<AuthDialogStep>("login");
  const [openCount, setOpenCount] = useState(0);
  const portalHostRef = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      subscribeToAuthDialog((requestedStep) => {
        setStep(requestedStep);
        setOpenCount((current) => current + 1);
        setOpen(true);
      }),
    [],
  );

  return (
    <>
      <div className="candy-theme" ref={portalHostRef} />
      <AuthDialog
        key={`${step}-${openCount}`}
        initialStep={step}
        onOpenChange={setOpen}
        open={open}
        portalContainer={portalHostRef}
      />
    </>
  );
}
