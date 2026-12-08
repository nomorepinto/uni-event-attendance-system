"use client";

import type { AuthDialogStep } from "@/components/AuthDialog";

type AuthDialogListener = (step: AuthDialogStep) => void;

const listeners = new Set<AuthDialogListener>();

/**
 * Tiny pub/sub so the header buttons and the landing CTAs (rendered in
 * different parts of the page tree) can open the single AuthDialog instance.
 */
export function openAuthDialog(step: AuthDialogStep = "login") {
  for (const listener of listeners) {
    listener(step);
  }
}

export function subscribeToAuthDialog(listener: AuthDialogListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
